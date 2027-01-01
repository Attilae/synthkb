"""Reading a manual's details to fill in the forms."""

import json

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from fake_openrouter import fake_details_reader
from pdfs import write_pdf
from synthkb import details, spending
from synthkb.api import create_app
from synthkb.database import get_session
from synthkb.details import ManualDetails, checked, details_reader_from_env
from synthkb.extract import ManualPage
from synthkb.models import Expense, Item, ManualReading
from synthkb.openrouter import DEFAULT_MODELS
from synthkb.parse import parse_pdf
from synthkb.storage import storage_from_env
from tokens import SECRET, auth

ADMIN = auth(role="admin", sub="admin_1")
MATHS = "maker: Make Noise; name: MATHS; kind: module; language: en; revision: v2;"
MATHS += " functions: envelope, lfo;"


class FakeStorage:
    def __init__(self) -> None:
        self.files: dict[str, bytes] = {}

    def exists(self, key) -> bool:
        return key in self.files

    def put(self, key, file) -> None:
        self.files[key] = file.read()

    def get(self, key) -> bytes:
        return self.files[key]


@pytest.fixture
def asked() -> list:
    """The messages of every call to the model."""
    return []


@pytest.fixture
def client(engine, asked, monkeypatch) -> TestClient:
    monkeypatch.setenv("AUTH_TOKEN_SECRET", SECRET)
    app = create_app(lambda: None)
    storage, read = FakeStorage(), fake_details_reader()

    def ask(messages):
        asked.append(messages)
        return read(messages)

    def session():
        with Session(engine) as session:
            yield session

    app.dependency_overrides[storage_from_env] = lambda: storage
    app.dependency_overrides[details_reader_from_env] = lambda: ask
    app.dependency_overrides[get_session] = session
    return TestClient(app)


@pytest.fixture
def pdf(tmp_path):
    def build(*pages) -> bytes:
        write_pdf(tmp_path / "manual.pdf", list(pages))
        return (tmp_path / "manual.pdf").read_bytes()

    return build


def send(client, path, body, headers=None, **params):
    return client.post(
        path,
        content=body,
        params=params,
        headers={"Content-Type": "application/pdf", **(headers or auth())},
    )


def read(client, body, headers=None, **params):
    return send(client, "/documents/details", body, headers, **params)


def test_an_admin_sees_what_was_read_at_upload(client, engine, asked, pdf) -> None:
    file = pdf(MATHS)
    first = read(client, file, file_name="maths.pdf")
    assert first.status_code == 200
    assert first.json() == {
        "maker": "Make Noise",
        "name": "MATHS",
        "kind": "module",
        "functions": ["envelope", "lfo"],
        "revision": "v2",
        "language": "en",
        "source_url": None,
        "rights_note": None,
        "item_id": None,
    }
    assert "maths.pdf" in asked[0][1]["content"]

    document_id = send(client, "/documents", file).json()["document_id"]
    with Session(engine) as session:
        item = Item(maker="Make Noise", name="Maths", kind="module")
        session.add(item)
        session.commit()
        item_id = item.id
    path = f"/documents/{document_id}/details"
    assert client.post(path, headers=ADMIN).json() == {
        **first.json(),
        "item_id": item_id,
    }
    assert len(asked) == 1
    assert client.post(path, headers=auth()).status_code == 403
    with Session(engine) as session:
        assert session.scalars(select(Expense.cost)).all() == [0.0001]


def test_an_upload_that_was_not_read_is_read_for_the_admin(client, asked, pdf) -> None:
    uploaded = send(client, "/documents", pdf(MATHS)).json()
    path = f"/documents/{uploaded['document_id']}/details"
    assert client.post(path, headers=ADMIN).json()["name"] == "MATHS"
    assert client.post(path, headers=ADMIN).json()["name"] == "MATHS"
    assert len(asked) == 1
    assert client.post("/documents/999999/details", headers=ADMIN).status_code == 404


def test_a_known_file_is_refused_before_it_is_read(client, asked, pdf) -> None:
    file = pdf(MATHS)
    send(client, "/documents", file)
    assert read(client, file).json()["detail"]["error"] == "duplicate_file"
    assert not asked


def test_failures_have_a_code_and_can_be_repeated(client, engine, asked, pdf) -> None:
    broken = read(client, b"%PDF-1.7 not really")
    assert (broken.status_code, broken.json()["detail"]["error"]) == (
        422,
        "unreadable_pdf",
    )
    assert not asked
    for _ in range(2):
        response = read(client, pdf("unreadable"))
        assert response.json()["detail"]["error"] == "reading_failed"
    assert len(asked) == 2
    with Session(engine) as session:
        assert session.scalars(select(ManualReading.details)).all() == [None, None]


def test_a_scan_is_identified_by_its_file_name(client, asked, pdf) -> None:
    found = read(client, pdf(None), file_name="maker: Doepfer;.pdf").json()
    assert found["maker"] == "Doepfer"


def test_readings_are_limited(client, asked, pdf, monkeypatch) -> None:
    monkeypatch.setattr(details, "DAILY_READINGS", 1)
    assert read(client, pdf("one")).status_code == 200
    assert read(client, pdf("two")).json()["detail"]["error"] == "too_many_readings"
    assert read(client, pdf("two"), auth(sub="user_2")).status_code == 200
    assert read(client, pdf("three"), ADMIN).status_code == 200
    assert read(client, pdf("four"), ADMIN).status_code == 200
    monkeypatch.setattr(spending, "daily_limit", lambda: 0)
    assert read(client, pdf("five"), ADMIN).json()["detail"]["error"] == (
        "spending_limit"
    )
    assert len(asked) == 4


def test_makers_are_spelled_as_on_our_items(client, engine, pdf) -> None:
    with Session(engine) as session:
        for maker in ("Make Noise", "Noise Engineering"):
            session.add(Item(maker=maker, name="Maths", kind="module"))
        session.commit()
    for stated, maker in {
        "MAKE NOISE Co": "Make Noise",
        "Noise": "Noise Engineering",
        "Makers": "Makers",
    }.items():
        found = read(client, pdf(f"maker: {stated}; name: maths;")).json()
        assert found["maker"] == maker
        assert (found["item_id"] is None) == (maker == "Makers")


def test_quotes_must_be_in_the_manual() -> None:
    pages = [ManualPage(page=1, text="Rev 1.2  www.make\nnoise.com\n© 2021 Make Noise")]
    good = ManualDetails(
        maker=" Make  Noise ",
        revision="rev 1.2",
        source_url="https://www.makenoise.com/",
        rights_note="© 2021 Make Noise",
    )
    assert checked(good, pages) == good.model_copy(update={"maker": "Make Noise"})
    bare = ManualDetails(source_url="www.makenoise.com")
    assert checked(bare, pages).source_url == "https://www.makenoise.com"
    invented = ManualDetails(
        name="x" * 201,
        revision="Rev 1.3",
        source_url="https://makenoise.example",
        rights_note="Free to share",
    )
    assert checked(invented, pages) == ManualDetails()


def test_only_the_first_and_last_pages_are_read(pdf) -> None:
    pages = parse_pdf(pdf(*(f"p{n}" for n in range(1, 13))), ends_only=True)
    assert [page.page for page in pages] == [1, 2, 3, 4, 5, 6, 11, 12]
    assert parse_pdf(pdf(None), ends_only=True) == []


def test_the_request_uses_the_details_schema() -> None:
    sent = []

    def answer(request: httpx.Request) -> httpx.Response:
        sent.append(json.loads(request.content))
        choice = {"finish_reason": "stop", "message": {"content": "{}"}}
        return httpx.Response(200, json={"model": "m", "choices": [choice]})

    client = httpx.Client(transport=httpx.MockTransport(answer))
    models = DEFAULT_MODELS.split(",")
    reply = details.openrouter_reader(client, "key", models)([])
    assert reply.output == ManualDetails()
    schema = sent[0]["response_format"]["json_schema"]["schema"]
    assert schema["required"] == list(ManualDetails.model_fields)


@pytest.mark.parametrize(
    ("kind", "read", "kept"),
    [
        ("module", ["filter", "filter", "vca", "lfo"], ["filter", "vca"]),
        ("module", None, []),
        ("synth", ["voice"], None),
    ],
)
def test_only_modules_keep_two_different_functions(kind, read, kept) -> None:
    draft = details.ManualDetails(kind=kind, functions=read)
    assert details.checked(draft, []).functions == kept
