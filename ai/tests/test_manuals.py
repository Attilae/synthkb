"""Correcting, moving, rechunking and deleting manuals."""

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from pdfs import write_pdf
from synthkb.jobs import (
    build_chunks,
    claim_job,
    fill_embeddings,
    publish,
    run_next_job,
)
from synthkb.models import (
    Chunk,
    Document,
    DocumentStatus,
    IngestionJob,
    Item,
    Request,
    Submission,
)
from synthkb.pictures import picture_key
from synthkb.specs import ItemSpecs
from synthkb.storage import document_key
from test_documents import (
    ADMIN,
    approve,
    approved,
    client,
    pdf,
    rerun,
    state,
    storage,
    upload,
    voyage,
)
from tokens import auth

__all__ = ["client", "pdf", "storage"]  # fixtures

admin = auth(**ADMIN)
DETAILS = {"revision": "v2", "language": "de"}
SPECS = ItemSpecs.model_validate(
    dict.fromkeys(ItemSpecs.model_fields)
    | {
        "maker": {"value": "Make Noise", "page": 1},
        "name": {"value": "Maths", "page": 1},
        "kind": {"value": "module", "page": 1},
        "hp": {"value": 20, "page": 3},
    }
).model_dump(mode="json")


def view(client, document_id):
    response = client.get(f"/documents/{document_id}", headers=admin)
    assert response.status_code == 200
    return response.json()


def correct(client, document_id, headers=admin, **details):
    return client.put(
        f"/documents/{document_id}", json={**DETAILS, **details}, headers=headers
    )


def remove(client, document_id, headers=admin):
    return client.delete(f"/documents/{document_id}", headers=headers)


def published(client, engine, storage, pdf) -> int:
    """With confirmed specs and a picture."""
    document_id = approved(client, pdf)
    run_next_job(engine, storage, voyage())
    storage.files[picture_key("p" * 64)] = b"picture"
    with Session(engine) as session:
        document = session.get_one(Document, document_id)
        document.specs_reviewed_by = "admin_1"
        document.item.specs = SPECS
        document.item.specs_verified_by = "admin_1"
        document.item.specs_document_id = document_id
        document.item.picture_sha256 = "p" * 64
        document.item.picture_document_id = document_id
        session.commit()
    return document_id


def add_item(engine, **values) -> int:
    with Session(engine) as session:
        session.add(item := Item(maker="Moog", name="DFAM", kind="synth", **values))
        session.commit()
        return item.id


def test_only_admins_manage_manuals(client, pdf) -> None:
    document_id = approved(client, pdf)
    assert correct(client, document_id, headers=auth()).status_code == 403
    assert remove(client, document_id, headers=auth()).status_code == 403
    url = f"/documents/{document_id}"
    assert client.get(url, headers=auth()).status_code == 403
    for response in (
        correct(client, 999999),
        remove(client, 999999),
        client.get("/documents/999999", headers=admin),
    ):
        assert response.status_code == 404


def test_details_are_corrected(client, engine, storage, pdf) -> None:
    document_id = published(client, engine, storage, pdf)
    item_id = view(client, document_id)["document"]["item"]["id"]
    source = "https://example.com/manual.pdf"
    changed = correct(client, document_id, item_id=item_id, source_url=source)
    assert changed.status_code == 200
    detail = view(client, document_id)
    assert detail["document"] == changed.json()
    assert detail["document"]["revision"] == "v2"
    assert detail["document"]["language"] == "de"
    assert detail["document"]["source_url"] == source
    assert detail["has_picture"]
    [page] = client.get(f"/catalog/{item_id}").json()["documents"]
    assert page["revision"] == "v2"
    assert client.get(f"/catalog/{item_id}").json()["specs"] is not None

    assert correct(client, document_id).json()["detail"]["error"] == "item_required"
    bad = correct(client, document_id, item_id=item_id, source_url="javascript:x")
    assert bad.status_code == 422
    assert correct(client, document_id, item_id=999999).status_code == 404


def test_a_waiting_upload_can_be_corrected_without_an_item(client, pdf) -> None:
    document_id = upload(client, pdf).json()["document_id"]
    assert correct(client, document_id).json()["revision"] == "v2"


def test_moving_takes_the_specs_and_picture_along(client, engine, storage, pdf) -> None:
    document_id = published(client, engine, storage, pdf)
    old_id = view(client, document_id)["document"]["item"]["id"]
    new_id = add_item(engine)
    with Session(engine) as session:
        session.add(Request(maker="Moog", name="DFAM", requested_by="user_1"))
        session.commit()
    assert correct(client, document_id, item_id=new_id).status_code == 200
    with Session(engine) as session:
        old, new = session.get_one(Item, old_id), session.get_one(Item, new_id)
        assert (old.specs, old.specs_document_id, old.picture_sha256) == (None,) * 3
        assert (new.specs, new.picture_document_id) == (None, document_id)
        # Checked again for the new item, starting from what was confirmed.
        document = session.get_one(Document, document_id)
        assert (document.extracted_specs, document.specs_reviewed_by) == (SPECS, None)
        assert session.scalars(select(Request.item_id)).one() == new_id
    assert client.get(f"/catalog/{old_id}").status_code == 404
    assert client.get(f"/catalog/{new_id}").json()["picture"] == "p" * 64


def test_moving_drops_the_vectors_with_the_old_name(
    client, engine, storage, pdf
) -> None:
    vectors = select(func.count(Chunk.embedding))
    document_id = published(client, engine, storage, pdf)
    first, second = add_item(engine), view(client, document_id)["document"]["item"]["id"]
    with Session(engine) as session:
        assert session.scalar(vectors) > 0
    assert correct(client, document_id, item_id=first).status_code == 200
    with Session(engine) as session:
        assert session.scalar(vectors) == 0
    list(fill_embeddings(engine, voyage()))
    with Session(engine) as session:
        assert session.scalar(vectors) > 0

    # Moved while a worker was busy with it.
    client.post(f"/documents/{document_id}/ingest", headers=admin)
    with Session(engine) as session:
        claim = claim_job(session)
    chunks = build_chunks(claim, storage, voyage())
    assert correct(client, document_id, item_id=second).status_code == 200
    with Session(engine) as session:
        publish(session, claim, chunks)
        assert session.scalar(vectors) == 0
        assert session.scalar(select(func.count()).select_from(Chunk)) > 0


def test_moving_keeps_the_picture_the_other_item_has(
    client, engine, storage, pdf, tmp_path
) -> None:
    write_pdf(tmp_path / "other.pdf", ["Another manual"])
    other = approved(client, pdf)
    first = view(client, other)["document"]["item"]["id"]
    with Session(engine) as session:
        item = session.get_one(Item, first)
        item.picture_sha256, item.picture_document_id = "a" * 64, other
        session.commit()
    second = add_item(engine)
    uploaded = upload(client, (tmp_path / "other.pdf").read_bytes()).json()
    approve(client, uploaded["submission_id"], {"item_id": second})
    with Session(engine) as session:
        item = session.get_one(Item, second)
        item.picture_sha256 = "b" * 64
        item.picture_document_id = uploaded["document_id"]
        session.commit()
    assert correct(client, uploaded["document_id"], item_id=first).status_code == 200
    with Session(engine) as session:
        assert session.get_one(Item, first).picture_sha256 == "a" * 64
        assert session.get_one(Item, second).picture_sha256 is None


def test_a_manual_is_split_again_with_other_sizes(
    client, engine, storage, tmp_path
) -> None:
    text = " ".join(f"word{number}" for number in range(400))
    write_pdf(tmp_path / "long.pdf", [text])
    document_id = approved(client, (tmp_path / "long.pdf").read_bytes())
    run_next_job(engine, storage, voyage())
    before = view(client, document_id)
    assert before["chunking"] == {"characters": 1500, "overlap": 200}
    assert not before["preparing"]

    def again(**sizes):
        return client.post(
            f"/documents/{document_id}/ingest", json=sizes, headers=admin
        )

    for wrong in ({"characters": 299}, {"characters": 3001}, {"overlap": -1}):
        assert again(**wrong).status_code == 422
    assert again(characters=400, overlap=101).status_code == 422
    assert again(characters=400, overlap=50).status_code == 202
    waiting = view(client, document_id)
    assert waiting["preparing"]
    assert waiting["chunks"] == before["chunks"]  # searchable meanwhile
    assert again(characters=500, overlap=50).status_code == 409
    run_next_job(engine, storage, voyage())
    after = view(client, document_id)
    assert after["chunking"] == {"characters": 400, "overlap": 50}
    assert after["chunks"] > before["chunks"]
    assert after["average_characters"] <= 400

    # A plain rerun keeps the choice.
    assert rerun(client, document_id).status_code == 202
    while run_next_job(engine, storage, voyage()):
        pass
    assert view(client, document_id)["chunks"] == after["chunks"]


def test_a_failed_rerun_is_explained(client, engine, storage, pdf) -> None:
    document_id = published(client, engine, storage, pdf)
    storage.files[document_key(view_sha(engine, document_id))] = b"broken"
    rerun(client, document_id)
    run_next_job(engine, storage, voyage())
    detail = view(client, document_id)
    assert "SHA-256" in detail["problem"]
    assert detail["document"]["status"] == "published"


def view_sha(engine, document_id) -> str:
    with Session(engine) as session:
        return session.get_one(Document, document_id).sha256


def test_deleting_leaves_only_the_item(client, engine, storage, pdf) -> None:
    waiting = upload(client, pdf).json()
    refused = remove(client, waiting["document_id"])
    assert refused.json()["detail"]["error"] == "not_reviewed"
    client.post(
        f"/submissions/{waiting['submission_id']}/reject",
        json={"reason": "Wrong"},
        headers=admin,
    )
    assert remove(client, waiting["document_id"]).status_code == 204
    assert storage.files == {}

    document_id = published(client, engine, storage, pdf)
    assert len(storage.files) == 2
    # Its specs are still waiting to be extracted, which must not get in the way.
    assert remove(client, document_id).status_code == 204
    assert storage.files == {}
    with Session(engine) as session:
        for table in (Document, Chunk, Submission, IngestionJob):
            assert session.scalar(select(func.count()).select_from(table)) == 0
        item = session.scalars(select(Item)).one()
        assert (item.specs, item.picture_sha256) == (None, None)
    assert client.get("/catalog").json() == []
    assert remove(client, document_id).status_code == 404
    assert upload(client, pdf).status_code == 201


def test_a_file_that_another_upload_has_is_kept(client, engine, storage, pdf) -> None:
    first = approved(client, pdf)
    client.post(
        f"/documents/{first}/withdraw", json={"reason": "Old"}, headers=admin
    )
    second = upload(client, pdf).json()["document_id"]
    assert remove(client, first).status_code == 204
    assert client.get(f"/documents/{second}/file", headers=admin).content == pdf


def test_a_file_deleted_during_an_upload_is_stored_again(
    client, engine, storage, pdf
) -> None:
    first = approved(client, pdf)
    client.post(
        f"/documents/{first}/withdraw", json={"reason": "Old"}, headers=admin
    )
    put, calls = storage.put, []

    def put_then_delete(key, file) -> None:
        put(key, file)
        calls.append(key)
        if len(calls) == 1:
            assert remove(client, first).status_code == 204

    storage.put = put_then_delete
    second = upload(client, pdf).json()["document_id"]
    assert client.get(f"/documents/{second}/file", headers=admin).content == pdf
    assert len(calls) == 2


def test_a_worker_drops_a_manual_that_was_deleted(client, engine, storage, pdf) -> None:
    document_id = approved(client, pdf)
    with Session(engine) as session:
        claim = claim_job(session)
    chunks = build_chunks(claim, storage, voyage())
    assert remove(client, document_id).status_code == 204
    with Session(engine) as session:
        publish(session, claim, chunks)
        assert session.scalar(select(func.count()).select_from(Chunk)) == 0


@pytest.mark.parametrize("status", ["rejected", "withdrawn"])
def test_inactive_manuals_cannot_be_corrected(client, engine, pdf, status) -> None:
    document_id = approved(client, pdf)
    with Session(engine) as session:
        session.get_one(Document, document_id).status = DocumentStatus(status)
        session.commit()
    assert correct(client, document_id, item_id=1).status_code == 409
    assert state(engine, document_id)[0] == status
