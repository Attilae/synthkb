"""Upload to search through real Postgres, real S3 storage and the real worker.

Needs TEST_DATABASE_URL and TEST_S3_ENDPOINT_URL; compose.test.yml runs both.
Only the embedding providers and OpenRouter are fake.
"""

import os
import uuid

import boto3
import httpx
import pytest
from botocore.config import Config
from fastapi.testclient import TestClient
from typer.testing import CliRunner

from fake_embeddings import OPENAI, VOYAGE, fake_embedders
from fake_openrouter import fake_extractor
from pdfs import write_pdf
from synthkb import cli
from synthkb.api import create_app
from synthkb.database import get_engine
from synthkb.embed import embedders_from_env
from synthkb.storage import storage_from_env
from tokens import SECRET, auth

S3_ENDPOINT_URL = os.environ.get("TEST_S3_ENDPOINT_URL")
ADMIN = auth(role="admin", sub="admin_1")
MATHS = {"new_item": {"maker": "Make Noise", "name": "Maths", "kind": "module"}}

pytestmark = pytest.mark.skipif(
    not S3_ENDPOINT_URL, reason="TEST_S3_ENDPOINT_URL is not set"
)


@pytest.fixture
def bucket(monkeypatch):
    """A bucket of its own, removed afterwards."""
    name = f"synthkb-test-{uuid.uuid4().hex}"
    for key, value in {
        "S3_ENDPOINT_URL": S3_ENDPOINT_URL,
        "S3_BUCKET": name,
        "AWS_ACCESS_KEY_ID": "synthkb",
        "AWS_SECRET_ACCESS_KEY": "synthkb-test",
        "AWS_DEFAULT_REGION": "us-east-1",
    }.items():
        monkeypatch.setenv(key, value)
    s3 = boto3.client(
        "s3",
        endpoint_url=S3_ENDPOINT_URL,
        config=Config(s3={"addressing_style": "path"}),
    )
    s3.create_bucket(Bucket=name)
    yield name
    for stored in s3.list_objects_v2(Bucket=name).get("Contents", []):
        s3.delete_object(Bucket=name, Key=stored["Key"])
    s3.delete_bucket(Bucket=name)


@pytest.fixture
def down() -> set[str]:
    """Embedding providers that are unavailable."""
    return set()


@pytest.fixture
def client(engine, bucket, down, monkeypatch):
    # `migrated` points DATABASE_URL at the temporary database. Forget anything
    # connected elsewhere, so the app and worker build their own from it.
    monkeypatch.setenv("AUTH_TOKEN_SECRET", SECRET)
    get_engine.cache_clear()
    storage_from_env.cache_clear()
    embedders = fake_embedders(down)
    monkeypatch.setattr(cli, "embedders_from_env", lambda: embedders)
    monkeypatch.setattr(cli, "openrouter_from_env", fake_extractor)
    app = create_app(lambda: None)
    app.dependency_overrides[embedders_from_env] = lambda: embedders
    yield TestClient(app)
    get_engine().dispose()
    get_engine.cache_clear()
    storage_from_env.cache_clear()


@pytest.fixture
def pdf(tmp_path) -> bytes:
    write_pdf(tmp_path / "maths.pdf", ["Rise and Fall", None, "Power 60mA"])
    return (tmp_path / "maths.pdf").read_bytes()


def upload(client, pdf) -> dict:
    response = client.post(
        "/documents",
        content=pdf,
        headers={"Content-Type": "application/pdf", **auth()},
    )
    assert response.status_code == 201, response.text
    return response.json()


def approve(client, submission_id: int) -> None:
    url = f"/submissions/{submission_id}/approve"
    response = client.post(url, json=MATHS, headers=ADMIN)
    assert response.status_code == 200, response.text


def work() -> None:
    result = CliRunner().invoke(cli.app, ["worker", "--once"])
    assert result.exit_code == 0, result.exception


def search(client, q: str) -> tuple[list[tuple[int, str]], bool]:
    response = client.get("/search", params={"q": q}, headers=auth())
    assert response.status_code == 200, response.text
    body = response.json()
    return [(row["page"], row["text"]) for row in body["results"]], body["degraded"]


def test_an_upload_is_searchable_only_after_approval(client, pdf) -> None:
    uploaded = upload(client, pdf)
    work()
    assert search(client, "power") == ([], False)

    approve(client, uploaded["submission_id"])
    assert search(client, "power") == ([], False)

    work()
    found, degraded = search(client, "power")
    assert (found[0], degraded) == ((3, "Power 60mA"), False)

    # Running it again replaces the chunks instead of adding more.
    url = f"/documents/{uploaded['document_id']}/ingest"
    assert client.post(url, headers=ADMIN).status_code == 202
    work()
    assert search(client, "power")[0] == found


def test_extracted_specs_are_public_only_after_an_admin_confirms(client, pdf) -> None:
    uploaded = upload(client, pdf)
    approve(client, uploaded["submission_id"])
    assert client.get("/catalog").json() == []
    work()

    [item] = client.get("/catalog").json()
    page = f"/catalog/{item['id']}"
    assert client.get(page).json()["specs"] is None

    url = f"/documents/{uploaded['document_id']}/specs"
    draft = client.get(url, headers=ADMIN).json()
    assert draft["state"] == "ready"
    assert draft["specs"]["current_plus_12v_ma"] == {"value": 60, "page": 3}
    assert client.put(url, json=draft["specs"], headers=ADMIN).status_code == 200
    assert client.get(page).json()["specs"] == draft["specs"]


def test_the_stored_pdf_is_private(client, bucket, pdf) -> None:
    document_id = upload(client, pdf)["document_id"]
    url = f"/documents/{document_id}/file"
    assert client.get(url, headers=ADMIN).content == pdf
    assert client.get(url, headers=auth()).status_code == 403

    key = boto3.client("s3", endpoint_url=S3_ENDPOINT_URL).list_objects_v2(
        Bucket=bucket
    )["Contents"][0]["Key"]
    for path in (bucket, f"{bucket}/{key}"):
        assert httpx.get(f"{S3_ENDPOINT_URL}/{path}").status_code == 403


def test_openai_takes_over_while_voyage_is_down(client, down, pdf) -> None:
    down.add(VOYAGE)
    approve(client, upload(client, pdf)["submission_id"])
    work()
    found, degraded = search(client, "power")
    assert (found[0], len(found), degraded) == ((3, "Power 60mA"), 2, False)

    # The worker adds the missing Voyage vectors once Voyage is back.
    down.clear()
    work()
    down.add(OPENAI)
    found, degraded = search(client, "power")
    assert (found[0], len(found), degraded) == ((3, "Power 60mA"), 2, False)

    # Without either, only the page with the word is found.
    down.add(VOYAGE)
    assert search(client, "power") == ([(3, "Power 60mA")], True)
