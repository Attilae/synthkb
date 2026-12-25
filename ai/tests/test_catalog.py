"""Spec extraction jobs, the admin review of drafts, and the public item pages."""

import hashlib

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import update
from sqlalchemy.orm import Session

from pdfs import write_pdf
from synthkb.api import create_app
from synthkb.database import get_session
from synthkb.jobs import MAX_ATTEMPTS, run_next_job
from synthkb.models import Document, IngestionJob, Item, JobKind
from synthkb.storage import document_key
from tokens import SECRET, auth

ADMIN = auth(role="admin", sub="admin_1")
SPECS = {"hp": {"value": 20, "page": 1}}


class FakeStorage:
    def __init__(self) -> None:
        self.files: dict[str, bytes] = {}

    def get(self, key: str) -> bytes:
        return self.files[key]


@pytest.fixture
def storage() -> FakeStorage:
    return FakeStorage()


@pytest.fixture
def client(engine, monkeypatch) -> TestClient:
    monkeypatch.setenv("AUTH_TOKEN_SECRET", SECRET)
    app = create_app(lambda: None)

    def session():
        with Session(engine) as session:
            yield session

    app.dependency_overrides[get_session] = session
    return TestClient(app)


@pytest.fixture
def add_manual(engine, storage, tmp_path):
    """A manual, published by default, with a job to extract its specs."""

    def add(name="Maths", status="published", item_id=None, job=True) -> Document:
        write_pdf(tmp_path / "manual.pdf", [f"{name} {len(storage.files)} 20 HP"])
        data = (tmp_path / "manual.pdf").read_bytes()
        sha256 = hashlib.sha256(data).hexdigest()
        storage.files[document_key(sha256)] = data
        with Session(engine, expire_on_commit=False) as session:
            if item_id is None:
                item = Item(maker="Make Noise", name=name, kind="module")
                session.add(item)
                session.flush()
                item_id = item.id
            document = Document(
                item_id=item_id, sha256=sha256, status=status, uploaded_by="user_1"
            )
            session.add(document)
            session.flush()
            if job:
                session.add(IngestionJob(document_id=document.id, kind=JobKind.SPECS))
            session.commit()
            return document

    return add


def specs(client, document_id: int) -> dict:
    return client.get(f"/documents/{document_id}/specs", headers=ADMIN).json()


def confirm(client, document_id: int, body=SPECS):
    return client.put(f"/documents/{document_id}/specs", json=body, headers=ADMIN)


def waiting(client) -> list[tuple[int, str]]:
    rows = client.get("/specs", headers=ADMIN).json()
    return [(row["document"]["id"], row["state"]) for row in rows]


def set_status(engine, document_id: int, status: str) -> None:
    with Session(engine) as session:
        session.execute(
            update(Document).where(Document.id == document_id).values(status=status)
        )
        session.commit()


# Extraction


def test_a_job_saves_a_draft_and_leaves_the_item_alone(
    client, engine, storage, add_manual
) -> None:
    manual = add_manual()
    assert waiting(client) == [(manual.id, "extracting")]
    assert not run_next_job(engine, storage, {})  # no provider: it keeps waiting

    seen = []
    assert run_next_job(engine, storage, {}, lambda pages: seen.extend(pages) or SPECS)
    assert [page.page for page in seen] == [1]
    assert waiting(client) == [(manual.id, "ready")]
    assert specs(client, manual.id)["specs"]["hp"] == SPECS["hp"]
    [item] = client.get("/catalog").json()
    assert item["hp"] is None
    assert client.get(f"/catalog/{manual.item_id}").json()["specs"] is None


def test_specs_wait_for_the_spending_limit(
    client, engine, storage, add_manual, monkeypatch
) -> None:
    manual = add_manual()
    monkeypatch.setenv("DAILY_LIMIT_USD", "0.01")
    assert not run_next_job(engine, storage, {}, lambda pages: pytest.fail("read"))
    assert waiting(client) == [(manual.id, "extracting")]
    monkeypatch.delenv("DAILY_LIMIT_USD")
    assert run_next_job(engine, storage, {}, lambda pages: SPECS)


def test_a_failing_model_does_not_unpublish_a_manual(
    client, engine, storage, add_manual
) -> None:
    manual = add_manual()

    def fail(pages):
        raise RuntimeError("no credits")

    for _ in range(MAX_ATTEMPTS):
        with Session(engine) as session:
            session.execute(update(IngestionJob).values(run_after=manual.created_at))
            session.commit()
        assert run_next_job(engine, storage, {}, fail)
    assert waiting(client) == [(manual.id, "failed")]
    assert len(client.get("/catalog").json()) == 1

    url = f"/documents/{manual.id}/specs/extract"
    assert client.post(url, headers=ADMIN).status_code == 202
    assert client.post(url, headers=ADMIN).json()["detail"]["error"] == "already_running"
    assert run_next_job(engine, storage, {}, lambda pages: SPECS)
    assert waiting(client) == [(manual.id, "ready")]


def test_a_citation_of_a_missing_page_is_not_saved(
    client, engine, storage, add_manual
) -> None:
    manual = add_manual()
    run_next_job(
        engine, storage, {}, lambda pages: {"hp": {"value": 20, "page": 9}}
    )
    assert specs(client, manual.id)["specs"] is None


def test_a_withdrawn_manual_is_not_read(client, engine, storage, add_manual) -> None:
    add_manual(status="withdrawn")
    assert not run_next_job(engine, storage, {}, lambda pages: pytest.fail("read"))


# Review


def test_confirmed_specs_are_public(client, add_manual) -> None:
    manual = add_manual()
    corrected = {**SPECS, "depth": {"value": 24.5, "page": 1}}
    assert confirm(client, manual.id, corrected).status_code == 200
    page = client.get(f"/catalog/{manual.item_id}").json()
    assert page["specs"]["depth"] == {"value": 24.5, "page": 1}
    assert page["specs_document_id"] == manual.id
    assert client.get("/catalog").json()[0]["hp"] == 20
    assert waiting(client) == []
    # Opened again, the form starts from what is public now.
    detail = specs(client, manual.id)
    assert (detail["reviewed"], detail["specs"]["depth"]["value"]) == (True, 24.5)

    assert confirm(client, manual.id, {"hp": {"value": 20}}).status_code == 422


def test_a_second_manual_can_be_skipped_or_replace_the_specs(
    client, add_manual
) -> None:
    first = add_manual()
    confirm(client, first.id)
    second = add_manual(item_id=first.item_id)
    assert specs(client, second.id)["other_manual_in_use"] is True

    url = f"/documents/{second.id}/specs/skip"
    assert client.post(url, headers=ADMIN).status_code == 204
    assert waiting(client) == []
    page = f"/catalog/{first.item_id}"
    assert client.get(page).json()["specs_document_id"] == first.id

    confirm(client, second.id, {"hp": {"value": 22, "page": 1}})
    assert client.get(page).json()["specs_document_id"] == second.id
    assert client.get("/catalog").json()[0]["hp"] == 22


@pytest.mark.parametrize("status", ["pending_review", "failed", "withdrawn"])
def test_only_published_manuals_are_shown(client, add_manual, status) -> None:
    manual = add_manual(status=status, job=False)
    assert client.get("/catalog").json() == []
    assert client.get(f"/catalog/{manual.item_id}").status_code == 404
    assert waiting(client) == []
    assert confirm(client, manual.id).status_code == 409


def test_specs_disappear_with_the_manual_they_cite(client, engine, add_manual) -> None:
    first = add_manual()
    confirm(client, first.id)
    add_manual(item_id=first.item_id)
    set_status(engine, first.id, "withdrawn")
    page = client.get(f"/catalog/{first.item_id}").json()
    assert (page["specs"], page["specs_document_id"]) == (None, None)
    assert client.get("/catalog").json()[0]["hp"] is None


def test_the_catalog_does_not_say_who_did_what(client, add_manual) -> None:
    manual = add_manual()
    confirm(client, manual.id)
    text = client.get(f"/catalog/{manual.item_id}").text + client.get("/catalog").text
    assert "admin_1" not in text and "user_1" not in text


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", "/specs"),
        ("GET", "/documents/1/specs"),
        ("PUT", "/documents/1/specs"),
        ("PUT", "/items/1/functions"),
        ("PUT", "/items/1/picture"),
        ("GET", "/documents/1/pictures"),
        ("POST", "/documents/1/specs/skip"),
        ("POST", "/documents/1/specs/extract"),
    ],
)
def test_only_admins_review_specs(monkeypatch, method, path) -> None:
    monkeypatch.setenv("AUTH_TOKEN_SECRET", SECRET)
    app = create_app(lambda: None)
    app.dependency_overrides[get_session] = lambda: None
    client = TestClient(app)
    assert client.request(method, path, json={}).status_code == 401
    assert client.request(method, path, json={}, headers=auth()).status_code == 403


def test_admins_set_what_a_module_does(client, engine, add_manual) -> None:
    item_id = add_manual().item_id
    path = f"/items/{item_id}/functions"

    def put(*functions, path=path):
        return client.put(path, json={"functions": functions}, headers=ADMIN)

    assert client.get(f"/catalog/{item_id}").json()["functions"] == []
    assert put("envelope", "lfo").json() == {"functions": ["envelope", "lfo"]}
    assert client.get(f"/catalog/{item_id}").json()["functions"] == ["envelope", "lfo"]
    assert client.get("/catalog").json()[0]["functions"] == ["envelope", "lfo"]
    assert put("vca", "vca").json() == {"functions": ["vca"]}
    assert put("vca", "lfo", "mixer").status_code == 422
    assert put("toaster").status_code == 422
    assert put().json() == {"functions": []}
    assert put("vca", path="/items/999999/functions").status_code == 404

    with Session(engine) as session:
        session.get_one(Item, item_id).kind = "synth"
        session.commit()
    assert put("vca").status_code == 422
    assert put().status_code == 200
