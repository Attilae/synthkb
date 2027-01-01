"""Upload, review and ingestion against a real, temporary database."""

import hashlib
import time
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from pdfs import write_pdf
from tokens import SECRET, auth
from synthkb import documents, jobs
from synthkb.api import create_app
from synthkb.database import get_session
from synthkb.jobs import (
    MAX_ATTEMPTS,
    claim_job,
    fill_embeddings,
    publish,
    run_next_job,
)
from synthkb.models import (
    EMBEDDING_DIMENSIONS,
    Chunk,
    Document,
    DocumentStatus,
    IngestionJob,
    JobKind,
    Item,
    Submission,
)
from synthkb.storage import document_key, storage_from_env

MATHS = {"new_item": {"maker": "Make Noise", "name": "Maths", "kind": "module"}}


class FakeStorage:
    def __init__(self) -> None:
        self.files: dict[str, bytes] = {}

    def put(self, key, file) -> None:
        self.files[key] = file.read()

    def get(self, key) -> bytes:
        return self.files[key]

    def exists(self, key) -> bool:
        return key in self.files

    def delete(self, key) -> None:
        self.files.pop(key, None)


class FakeEmbedder:
    def __init__(self, error: Exception | None = None) -> None:
        self.error = error

    def embed_documents(self, texts):
        if self.error:
            raise self.error
        return [[0.1] * EMBEDDING_DIMENSIONS for _ in texts]


def voyage(error: Exception | None = None) -> dict:
    return {"embedding": FakeEmbedder(error)}


def both(voyage_error=None, openai_error=None) -> dict:
    return {
        "embedding": FakeEmbedder(voyage_error),
        "openai_embedding": FakeEmbedder(openai_error),
    }


@pytest.fixture
def storage() -> FakeStorage:
    return FakeStorage()


def build_client(storage, monkeypatch) -> TestClient:
    monkeypatch.setenv("AUTH_TOKEN_SECRET", SECRET)
    app = create_app(lambda: None)
    app.dependency_overrides[storage_from_env] = lambda: storage
    return TestClient(app)


@pytest.fixture
def client(engine, storage, monkeypatch) -> TestClient:
    client = build_client(storage, monkeypatch)

    def session():
        with Session(engine) as session:
            yield session

    client.app.dependency_overrides[get_session] = session
    return client


@pytest.fixture
def offline(storage, monkeypatch) -> TestClient:
    """For requests that must be refused before the database is used."""
    client = build_client(storage, monkeypatch)
    client.app.dependency_overrides[get_session] = lambda: None
    return client


@pytest.fixture
def pdf(tmp_path) -> bytes:
    write_pdf(tmp_path / "maths.pdf", ["Rise and Fall", None, "Power 60mA"])
    return (tmp_path / "maths.pdf").read_bytes()


ADMIN = {"role": "admin", "sub": "admin_1"}


def upload(client, body, headers=None, content_type="application/pdf", **params):
    return client.post(
        "/documents",
        content=body,
        params=params,
        headers={"Content-Type": content_type, **(headers or auth())},
    )


def approve(client, submission_id, body=MATHS):
    return client.post(
        f"/submissions/{submission_id}/approve", json=body, headers=auth(**ADMIN)
    )


def rerun(client, document_id):
    return client.post(f"/documents/{document_id}/ingest", headers=auth(**ADMIN))


def approved(client, pdf) -> int:
    submitted = upload(client, pdf).json()
    assert approve(client, submitted["submission_id"]).status_code == 200
    return submitted["document_id"]


def state(engine, document_id) -> tuple[str, list[tuple[int, int, str]]]:
    with Session(engine) as session:
        document = session.get_one(Document, document_id)
        chunks = session.scalars(select(Chunk).order_by(Chunk.position))
        return document.status.value, [(c.position, c.page, c.text) for c in chunks]


def job(engine, kind=JobKind.INGEST) -> IngestionJob:
    query = select(IngestionJob).where(IngestionJob.kind == kind)
    with Session(engine) as session:
        return session.scalars(query.order_by(IngestionJob.id)).all()[-1]


def make_due(engine) -> None:
    with engine.begin() as connection:
        connection.execute(
            text(
                "UPDATE ingestion_jobs SET run_after = now(),"
                " locked_until = now() - interval '1 second'"
            )
        )


PUBLISHED = ("published", [(0, 1, "Rise and Fall"), (1, 3, "Power 60mA")])


# Access


@pytest.mark.parametrize(
    "headers",
    [
        {"Authorization": "Bearer nonsense"},
        auth(secret="x" * 32),
        auth(exp=time.time() - 1),
        auth(exp=None),
        auth(aud="other"),
        auth(role="owner"),
        auth(role=None),
    ],
)
def test_bad_tokens_are_refused(offline, storage, pdf, headers) -> None:
    assert upload(offline, pdf, headers=headers).status_code == 401
    assert storage.files == {}


def test_a_token_is_required(offline) -> None:
    assert offline.post("/documents").status_code == 401


def test_a_missing_secret_refuses_everyone(offline, monkeypatch, pdf) -> None:
    monkeypatch.setenv("AUTH_TOKEN_SECRET", "")
    with pytest.raises(RuntimeError, match="AUTH_TOKEN_SECRET"):
        upload(offline, pdf)


@pytest.mark.parametrize(
    "path", ["/submissions/1/approve", "/submissions/1/reject", "/documents/1/ingest"]
)
def test_only_admins_review(offline, path) -> None:
    response = offline.post(path, json={"reason": "x"}, headers=auth())
    assert response.status_code == 403


@pytest.mark.parametrize("path", ["/submissions", "/documents/1/file"])
def test_only_admins_see_submissions_and_files(offline, path) -> None:
    assert offline.get(path).status_code == 401
    assert offline.get(path, headers=auth()).status_code == 403


@pytest.mark.parametrize("path", ["/uploads", "/items"])
def test_lists_need_a_token(offline, path) -> None:
    assert offline.get(path).status_code == 401


# File checks


def test_other_file_types_are_refused(offline, storage, pdf) -> None:
    assert upload(offline, pdf, content_type="image/png").status_code == 415
    assert upload(offline, b"MZ not a pdf").status_code == 415
    assert upload(offline, b"").status_code == 415
    assert storage.files == {}


@pytest.mark.parametrize("streamed", [False, True])
def test_large_files_are_refused(offline, storage, monkeypatch, streamed) -> None:
    monkeypatch.setattr(documents, "MAX_UPLOAD_BYTES", 10)
    parts = [b"%PDF-", b"123456"]
    # A streamed body has no Content-Length to check first.
    response = upload(offline, iter(parts) if streamed else b"".join(parts))
    assert response.status_code == 413
    assert response.json()["detail"] == {"error": "file_too_large", "max_bytes": 10}
    assert storage.files == {}


def test_bad_file_names_are_refused(offline, pdf) -> None:
    for name in ["a\x00.pdf", "a\n.pdf", "x" * 256]:
        assert upload(offline, pdf, file_name=name).status_code == 422


def test_unsafe_source_links_are_refused(offline, pdf) -> None:
    assert upload(offline, pdf, source_url="javascript:alert(1)").status_code == 422


# Upload


def test_an_upload_is_stored_and_waits_for_review(client, engine, storage, pdf) -> None:
    response = upload(client, pdf, source_url="https://example.com/maths.pdf")
    assert response.status_code == 201
    assert response.json()["status"] == "pending_review"
    sha256 = hashlib.sha256(pdf).hexdigest()
    assert storage.files == {document_key(sha256): pdf}
    with Session(engine) as session:
        document = session.scalars(select(Document)).one()
        submission = session.scalars(select(Submission)).one()
        assert (document.sha256, document.uploaded_by) == (sha256, "user_1")
        assert document.source_url == "https://example.com/maths.pdf"
        assert submission.document_id == document.id
        assert submission.submitted_by == "user_1"
        assert session.scalar(select(func.count()).select_from(IngestionJob)) == 0


def test_a_duplicate_is_refused_without_exposing_a_pending_file(client, pdf) -> None:
    document_id = upload(client, pdf).json()["document_id"]
    known = {"error": "duplicate_file", "document_id": document_id}
    for headers, detail in [
        (auth(), known),
        (auth(**ADMIN), known),
        (auth(sub="user_2"), {"error": "duplicate_file"}),
    ]:
        response = upload(client, pdf, headers=headers)
        assert (response.status_code, response.json()["detail"]) == (409, detail)


def test_simultaneous_uploads_create_one_document(client, engine, storage, pdf) -> None:
    barrier = Barrier(2, timeout=10)
    put = storage.put

    def put_together(key, file) -> None:
        barrier.wait()  # both have passed the first duplicate check
        put(key, file)

    storage.put = put_together
    with ThreadPoolExecutor(2) as pool:
        codes = pool.map(lambda _: upload(client, pdf).status_code, range(2))
        assert sorted(codes) == [201, 409]
    with Session(engine) as session:
        assert session.scalar(select(func.count()).select_from(Document)) == 1
        assert session.scalar(select(func.count()).select_from(Submission)) == 1


def test_an_unknown_item_is_refused(client, storage, pdf) -> None:
    assert upload(client, pdf, item_id=999).status_code == 404
    assert storage.files == {}


# Review


def listed(client, **params):
    response = client.get("/submissions", params=params, headers=auth(**ADMIN))
    assert response.status_code == 200
    return response.json()


def test_admins_list_pending_submissions(client, engine, pdf) -> None:
    assert listed(client) == {"submissions": [], "next_after": None}
    with Session(engine) as session:
        item = Item(maker="Make Noise", name="Maths", kind="module")
        session.add(item)
        session.commit()
        item_id = item.id
    first = upload(
        client, pdf, item_id=item_id, source_url="https://example.com/m.pdf"
    ).json()
    second = upload(client, pdf + b"\n", headers=auth(sub="user_2")).json()

    known, unknown = listed(client)["submissions"]
    assert (known["id"], known["submitted_by"]) == (first["submission_id"], "user_1")
    assert known["document"]["id"] == first["document_id"]
    assert known["document"]["source_url"] == "https://example.com/m.pdf"
    assert known["document"]["item"] == {
        "id": item_id,
        "maker": "Make Noise",
        "name": "Maths",
        "kind": "module",
    }
    assert unknown["id"] == second["submission_id"]
    assert unknown["document"]["item"] is None

    assert approve(client, first["submission_id"], {}).status_code == 200
    assert [row["id"] for row in listed(client)["submissions"]] == [unknown["id"]]
    reviewed = listed(client, status="approved")["submissions"]
    assert [row["reviewed_by"] for row in reviewed] == ["admin_1"]


def test_submissions_are_paged(client, pdf) -> None:
    ids = [
        upload(client, pdf + b"\n" * extra).json()["submission_id"]
        for extra in range(3)
    ]
    page = listed(client, limit=2)
    assert [row["id"] for row in page["submissions"]] == ids[:2]
    assert page["next_after"] == ids[1]
    page = listed(client, limit=2, after=page["next_after"])
    assert [row["id"] for row in page["submissions"]] == ids[2:]
    assert page["next_after"] is None


def test_reviewed_submissions_are_listed_newest_first(client, pdf) -> None:
    ids = []
    for extra in range(3):
        ids.append(upload(client, pdf + b"\n" * extra).json()["submission_id"])
        url = f"/submissions/{ids[-1]}/reject"
        client.post(url, json={"reason": "blurry"}, headers=auth(**ADMIN))
    page = listed(client, status="rejected", limit=2)
    assert [row["id"] for row in page["submissions"]] == ids[:0:-1]
    page = listed(client, status="rejected", limit=2, after=page["next_after"])
    assert [row["id"] for row in page["submissions"]] == ids[:1]
    assert page["next_after"] is None


def test_users_follow_their_own_uploads(client, pdf) -> None:
    first = upload(client, pdf, file_name="maths.pdf").json()
    second = upload(client, pdf + b"\n", file_name="mäths v2.pdf").json()
    upload(client, pdf + b"\n\n", headers=auth(sub="user_2"))
    url = f"/submissions/{first['submission_id']}/reject"
    client.post(url, json={"reason": "blurry"}, headers=auth(**ADMIN))

    rows = client.get("/uploads", headers=auth()).json()
    assert [
        (row["id"], row["document"]["file_name"], row["document"]["status"])
        for row in rows
    ] == [
        (second["submission_id"], "mäths v2.pdf", "pending_review"),
        (first["submission_id"], "maths.pdf", "rejected"),
    ]
    assert [row["reason"] for row in rows] == [None, "blurry"]
    assert "reviewed_by" not in rows[1]


def test_items_are_listed_by_maker_and_name(client, engine) -> None:
    with Session(engine) as session:
        for maker, name in [("moog", "DFAM"), ("Make Noise", "Maths"), ("Make Noise", "DPO")]:
            session.add(Item(maker=maker, name=name, kind="module"))
        session.commit()
    rows = client.get("/items", headers=auth()).json()
    assert [row["name"] for row in rows] == ["DPO", "Maths", "DFAM"]
    assert set(rows[0]) == {"id", "maker", "name", "kind"}


def test_admins_view_the_pdf(client, pdf) -> None:
    document_id = upload(client, pdf).json()["document_id"]
    response = client.get(f"/documents/{document_id}/file", headers=auth(**ADMIN))
    assert (response.status_code, response.content) == (200, pdf)
    assert response.headers["content-type"] == "application/pdf"
    assert response.headers["content-disposition"].startswith("inline")
    assert response.headers["cache-control"] == "private, no-store"
    missing = client.get("/documents/999999/file", headers=auth(**ADMIN))
    assert missing.status_code == 404


def test_approval_confirms_the_item_and_queues_one_job(client, engine, pdf) -> None:
    submission_id = upload(client, pdf).json()["submission_id"]
    response = approve(client, submission_id)
    assert response.json()["status"] == "approved"
    assert approve(client, submission_id).status_code == 409
    with Session(engine) as session:
        assert session.scalars(select(Item)).one().name == "Maths"
        assert session.scalars(select(Submission)).one().reviewed_by == "admin_1"
        assert session.scalar(select(func.count()).select_from(IngestionJob)) == 1


def test_approval_needs_a_known_item(client, engine, pdf) -> None:
    submission_id = upload(client, pdf).json()["submission_id"]
    assert approve(client, submission_id, {}).status_code == 422
    assert approve(client, submission_id, {"item_id": 999}).status_code == 404
    with Session(engine) as session:
        item = Item(maker="make noise", name="MATHS", kind="module")
        session.add(item)
        session.commit()
        item_id = item.id
    response = approve(client, submission_id)
    assert response.json()["detail"] == {"error": "item_exists", "item_id": item_id}
    assert approve(client, submission_id, {"item_id": item_id}).status_code == 200


def test_approval_without_a_body_keeps_the_uploaded_item(client, engine, pdf) -> None:
    with Session(engine) as session:
        item = Item(maker="Make Noise", name="Maths", kind="module")
        session.add(item)
        session.commit()
        item_id = item.id
    submission_id = upload(client, pdf, item_id=item_id).json()["submission_id"]
    response = client.post(
        f"/submissions/{submission_id}/approve", headers=auth(**ADMIN)
    )
    assert (response.status_code, response.json()["item_id"]) == (200, item_id)


def test_a_rejected_file_is_not_ingested_and_can_return(client, engine, pdf) -> None:
    submission_id = upload(client, pdf).json()["submission_id"]
    path = f"/submissions/{submission_id}/reject"
    assert client.post(path, json={"reason": " "}, headers=auth(**ADMIN)).is_error
    response = client.post(path, json={"reason": "Wrong"}, headers=auth(**ADMIN))
    assert response.json()["status"] == "rejected"
    assert approve(client, submission_id).status_code == 409
    with Session(engine) as session:
        assert claim_job(session) is None
    assert upload(client, pdf).status_code == 201


# Ingestion


def test_the_job_publishes_cited_chunks(client, engine, storage, pdf) -> None:
    document_id = approved(client, pdf)
    assert run_next_job(engine, storage, voyage())
    assert state(engine, document_id) == PUBLISHED
    assert job(engine).status == "succeeded"
    assert not run_next_job(engine, storage, voyage())


def test_rerunning_creates_no_duplicates(client, engine, storage, pdf) -> None:
    document_id = approved(client, pdf)
    run_next_job(engine, storage, voyage())
    for _ in range(2):
        assert rerun(client, document_id).status_code == 202
        assert rerun(client, document_id).json()["detail"]["error"] == "already_running"
        assert state(engine, document_id) == PUBLISHED  # searchable meanwhile
        assert run_next_job(engine, storage, voyage())
        assert state(engine, document_id) == PUBLISHED


def test_a_failed_rerun_keeps_the_published_chunks(client, engine, storage, pdf) -> None:
    document_id = approved(client, pdf)
    run_next_job(engine, storage, voyage())
    rerun(client, document_id)
    storage.files = {key: b"changed" for key in storage.files}
    run_next_job(engine, storage, voyage())
    assert job(engine).status == "failed"
    assert state(engine, document_id) == PUBLISHED


def test_temporary_errors_are_retried_then_fail(client, engine, storage, pdf) -> None:
    document_id = approved(client, pdf)
    broken = voyage(httpx.ConnectError("down"))
    for attempt in range(1, MAX_ATTEMPTS + 1):
        assert run_next_job(engine, storage, broken)
        assert job(engine).attempts == attempt
        assert not run_next_job(engine, storage, broken)  # waits before retrying
        make_due(engine)
    assert (job(engine).status, job(engine).error) == ("failed", "ConnectError: down")
    assert state(engine, document_id) == ("failed", [])
    assert rerun(client, document_id).json()["status"] == "approved"
    run_next_job(engine, storage, voyage())
    assert state(engine, document_id) == PUBLISHED


def test_an_unreadable_file_fails_at_once(client, engine, storage) -> None:
    document_id = approved(client, b"%PDF-1.7 broken")
    run_next_job(engine, storage, voyage())
    assert (job(engine).status, job(engine).attempts) == ("failed", 1)
    assert state(engine, document_id) == ("failed", [])


def test_a_crashed_worker_is_replaced_and_cannot_write(
    client, engine, storage, pdf
) -> None:
    document_id = approved(client, pdf)
    with Session(engine) as session:
        stale = claim_job(session)
    with Session(engine) as session:
        assert claim_job(session) is None  # the lease holds
    make_due(engine)
    assert run_next_job(engine, storage, voyage())
    late = jobs.build_chunks(stale, storage, voyage())
    with Session(engine) as session:
        publish(session, stale, late)
    assert state(engine, document_id) == PUBLISHED
    assert job(engine).attempts == 2


def test_a_job_that_keeps_crashing_stops(client, engine, pdf) -> None:
    document_id = approved(client, pdf)
    with Session(engine) as session:
        for _ in range(MAX_ATTEMPTS):
            assert claim_job(session)
            make_due(engine)
        assert claim_job(session) is None
    assert state(engine, document_id) == ("failed", [])


def test_two_workers_do_not_take_the_same_job(client, engine, pdf) -> None:
    approved(client, pdf)

    def claim(_):
        with Session(engine) as session:
            return claim_job(session)

    with ThreadPoolExecutor(4) as pool:
        assert sum(result is not None for result in pool.map(claim, range(4))) == 1


def test_an_admin_withdraws_a_manual(client, engine, storage, pdf) -> None:
    submission_id = upload(client, pdf).json()["submission_id"]
    [own] = client.get("/uploads", headers=auth()).json()
    document_id = own["document"]["id"]
    url = f"/documents/{document_id}/withdraw"
    body = {"reason": "The maker asked us to"}

    def withdraw(headers):
        return client.post(url, json=body, headers=headers)

    admin = auth(**ADMIN)
    assert withdraw(auth()).status_code == 403
    assert withdraw(admin).json()["detail"]["error"] == "not_withdrawable"
    assert approve(client, submission_id).status_code == 200
    run_next_job(engine, storage, voyage())
    assert client.post(url, json={"reason": " "}, headers=admin).status_code == 422
    assert withdraw(admin).json()["status"] == "withdrawn"
    assert state(engine, document_id) == ("withdrawn", [])
    assert withdraw(admin).status_code == 409
    assert rerun(client, document_id).status_code == 409

    [own] = client.get("/uploads", headers=auth()).json()
    assert (own["document"]["status"], own["reason"]) == ("withdrawn", body["reason"])
    assert client.get("/catalog").json() == []
    assert not run_next_job(engine, storage, voyage(), lambda pages: pytest.fail("read"))
    assert upload(client, pdf).status_code == 201


def test_a_document_withdrawn_during_the_job_stays_hidden(
    client, engine, storage, pdf
) -> None:
    document_id = approved(client, pdf)
    with Session(engine) as session:
        claim = claim_job(session)
    chunks = jobs.build_chunks(claim, storage, voyage())
    with engine.begin() as connection:
        connection.execute(text("UPDATE documents SET status = 'withdrawn'"))
    with Session(engine) as session:
        publish(session, claim, chunks)
    assert state(engine, document_id) == ("withdrawn", [])
    assert job(engine).status == "failed"


DOWN = httpx.ConnectError("down")
REFUSED = httpx.HTTPStatusError(
    "bad", request=httpx.Request("POST", "http://x"), response=httpx.Response(400)
)


def filled(engine) -> list[tuple[bool, bool]]:
    """For each chunk, whether it has a Voyage and an OpenAI vector."""
    with Session(engine) as session:
        return [
            (chunk.embedding is not None, chunk.openai_embedding is not None)
            for chunk in session.scalars(select(Chunk).order_by(Chunk.position))
        ]


@pytest.mark.parametrize(
    ("embedders", "expected"),
    [
        (both(), (True, True)),
        (both(voyage_error=DOWN), (False, True)),
        (both(voyage_error=REFUSED), (False, True)),
        (both(openai_error=DOWN), (True, False)),
    ],
)
def test_one_working_provider_is_enough_to_publish(
    client, engine, storage, pdf, embedders, expected
) -> None:
    document_id = approved(client, pdf)
    run_next_job(engine, storage, embedders)
    assert state(engine, document_id) == PUBLISHED
    assert set(filled(engine)) == {expected}


@pytest.mark.parametrize(
    ("embedders", "status"),
    [
        (both(DOWN, DOWN), "queued"),
        (both(REFUSED, DOWN), "queued"),
        (both(DOWN, REFUSED), "queued"),
        (both(REFUSED, REFUSED), "failed"),
    ],
)
def test_a_job_is_retried_if_any_provider_might_recover(
    client, engine, storage, pdf, embedders, status
) -> None:
    approved(client, pdf)
    run_next_job(engine, storage, embedders)
    assert job(engine).status == status


def test_missing_vectors_are_filled_in_later(
    client, engine, storage, pdf, monkeypatch
) -> None:
    monkeypatch.setattr(jobs, "BATCH_SIZE", 1)
    approved(client, pdf)
    run_next_job(engine, storage, both(voyage_error=DOWN))
    count = len(filled(engine))
    assert count > 1
    # Still down: stop after one try instead of trying every batch.
    assert list(fill_embeddings(engine, both(voyage_error=DOWN))) == []
    # Refused texts do not stop the batches after them.
    assert len(list(fill_embeddings(engine, both(voyage_error=REFUSED)))) == count
    assert set(filled(engine)) == {(False, True)}
    assert len(list(fill_embeddings(engine, both()))) == count
    assert set(filled(engine)) == {(True, True)}
    assert list(fill_embeddings(engine, both())) == []


def test_vectors_carry_the_name_of_the_item_but_the_text_does_not(
    client, engine, storage, pdf
) -> None:
    sent: list[str] = []

    class Recorder:
        def embed_documents(self, texts):
            sent.extend(texts)
            return [[1.0] * EMBEDDING_DIMENSIONS for _ in texts]

    approved(client, pdf)
    run_next_job(engine, storage, {"embedding": Recorder()})
    with Session(engine) as session:
        texts = list(session.scalars(select(Chunk.text).order_by(Chunk.position)))
    expected = [f"Make Noise Maths manual\n{text}" for text in texts]
    assert sent == expected
    sent.clear()
    # Filling in and embedding again send the same as ingestion did.
    assert list(fill_embeddings(engine, {"embedding": Recorder()})) == []
    list(fill_embeddings(engine, {"openai_embedding": Recorder()}))
    list(fill_embeddings(engine, {"embedding": Recorder()}, again=True))
    assert sent == expected * 2


def test_withdrawn_manuals_are_not_sent_to_a_provider(
    client, engine, storage, pdf
) -> None:
    document_id = approved(client, pdf)
    run_next_job(engine, storage, both(voyage_error=DOWN))
    with Session(engine) as session:
        session.get_one(Document, document_id).status = DocumentStatus.WITHDRAWN
        session.commit()
    assert list(fill_embeddings(engine, both())) == []
    assert set(filled(engine)) == {(False, True)}


def test_a_new_module_can_have_functions_but_a_synth_cannot(
    client, engine, pdf
) -> None:
    submission_id = upload(client, pdf).json()["submission_id"]
    new = {**MATHS["new_item"], "functions": ["envelope", "lfo"]}
    synth = {"new_item": {**new, "kind": "synth"}}
    assert approve(client, submission_id, synth).status_code == 422
    assert approve(client, submission_id, {"new_item": new}).status_code == 200
    with Session(engine) as session:
        assert session.scalars(select(Item.functions)).one() == ["envelope", "lfo"]
