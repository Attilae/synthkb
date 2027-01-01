"""What admins can do with a manual after its review: correct, move or delete it.

Rerunning and withdrawing are in documents.py.
"""

from fastapi import APIRouter
from pydantic import BaseModel
from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from synthkb.auth import CurrentAdmin
from synthkb.chunk import Chunking
from synthkb.documents import (
    INACTIVE,
    DatabaseSession,
    DocumentDetails,
    DocumentSummary,
    FileStorage,
    error,
    lock_file,
)
from synthkb.jobs import chunking_of, has_active_job
from synthkb.models import (
    Chunk,
    Document,
    DocumentStatus,
    IngestionJob,
    Item,
    JobKind,
    JobStatus,
    Submission,
)
from synthkb.picture_routes import shown_picture
from synthkb.pictures import picture_key
from synthkb.requests import fulfil_matching
from synthkb.storage import document_key

router = APIRouter()


class ManualDetail(BaseModel):
    document: DocumentSummary
    chunking: Chunking
    # Of the text that can be searched now.
    chunks: int
    average_characters: int
    preparing: bool
    # Why the last attempt to prepare it failed.
    problem: str | None
    # Whether its item shows a picture, from this manual or another.
    has_picture: bool


@router.get("/documents/{document_id}")
def view_manual(
    document_id: int, admin: CurrentAdmin, session: DatabaseSession
) -> ManualDetail:
    document = session.get(Document, document_id)
    if document is None:
        raise error(404, "document_not_found")
    chunks, average = session.execute(
        select(func.count(), func.avg(func.length(Chunk.text))).where(
            Chunk.document_id == document_id
        )
    ).one()
    last = session.scalar(
        select(IngestionJob)
        .where(
            IngestionJob.document_id == document_id,
            IngestionJob.kind == JobKind.INGEST,
        )
        .order_by(IngestionJob.id.desc())
        .limit(1)
    )
    return ManualDetail(
        document=DocumentSummary.model_validate(document),
        chunking=chunking_of(document),
        chunks=chunks,
        average_characters=round(average or 0),
        preparing=has_active_job(session, document_id),
        problem=last.error if last and last.status is JobStatus.FAILED else None,
        has_picture=document.item_id is not None
        and shown_picture(session, document.item_id) is not None,
    )


def move(session: Session, document: Document, item_id: int) -> None:
    """Give the manual to another item, with what was taken from it."""
    items = {
        item.id: item
        for item in session.scalars(
            select(Item)
            .where(Item.id.in_([item_id, document.item_id]))
            .order_by(Item.id)  # so that two moves cannot wait for each other
            .with_for_update()
        )
    }
    new = items.get(item_id)
    if new is None:
        raise error(404, "item_not_found")
    old = items.get(document.item_id) if document.item_id is not None else None
    if old is not None and old.specs_document_id == document.id:
        # They were confirmed for the other item, so an admin checks them again.
        document.extracted_specs = old.specs
        old.specs = old.specs_verified_by = old.specs_document_id = None
    if old is not None and old.picture_document_id == document.id:
        if new.picture_document_id is None:
            new.picture_sha256 = old.picture_sha256
            new.picture_document_id = document.id
        old.picture_sha256 = old.picture_document_id = None
    # Vectors carry the item's name. The worker makes new ones within minutes; until
    # then only the words of this manual are searched.
    session.execute(
        update(Chunk)
        .where(Chunk.document_id == document.id)
        .values(embedding=None, openai_embedding=None)
    )
    document.specs_reviewed_by = None
    document.item_id = new.id
    session.flush()
    if document.status is DocumentStatus.PUBLISHED:
        fulfil_matching(session, new.id)


@router.put("/documents/{document_id}")
def correct_manual(
    document_id: int,
    body: DocumentDetails,
    admin: CurrentAdmin,
    session: DatabaseSession,
) -> DocumentSummary:
    document = session.get(Document, document_id, with_for_update=True)
    if document is None:
        raise error(404, "document_not_found")
    if document.status in INACTIVE:
        raise error(409, "not_editable", status=document.status)
    if body.item_id is None and document.item_id is not None:
        raise error(422, "item_required")
    if body.item_id is not None and body.item_id != document.item_id:
        move(session, document, body.item_id)
    document.revision = body.revision
    document.language = body.language
    document.source_url = str(body.source_url) if body.source_url else None
    document.rights_note = body.rights_note
    session.commit()
    return DocumentSummary.model_validate(document)


@router.delete("/documents/{document_id}", status_code=204)
def delete_manual(
    document_id: int,
    admin: CurrentAdmin,
    session: DatabaseSession,
    storage: FileStorage,
) -> None:
    """Delete the file and everything made from it, for good.

    Its item stays. Answers that quote it are no longer shown.
    """
    jobs = select(IngestionJob.id).where(IngestionJob.document_id == document_id)
    # Jobs first, like the worker, because they are deleted with the document. A
    # worker that is busy with one finds nothing to write to.
    locked = set(session.scalars(jobs.order_by(IngestionJob.id).with_for_update()))
    document = session.get(Document, document_id, with_for_update=True)
    if document is None:
        raise error(404, "document_not_found")
    if document.status is DocumentStatus.PENDING_REVIEW:
        raise error(409, "not_reviewed")
    if set(session.scalars(jobs)) != locked:
        raise error(409, "already_running")
    sha256 = document.sha256
    picture = session.scalar(
        select(Item.picture_sha256).where(Item.picture_document_id == document_id)
    )
    session.execute(
        update(Item)
        .where(Item.specs_document_id == document_id)
        .values(specs=None, specs_verified_by=None, specs_document_id=None)
    )
    session.execute(
        update(Item)
        .where(Item.picture_document_id == document_id)
        .values(picture_sha256=None, picture_document_id=None)
    )
    session.execute(delete(Submission).where(Submission.document_id == document_id))
    session.execute(delete(Document).where(Document.id == document_id))

    # Files go before the commit: if that fails, the manual is still listed and can be
    # deleted again. The other way round, a file could stay that nobody knows of.
    lock_file(session, sha256)
    if picture and not session.scalar(
        select(Item.id).where(Item.picture_sha256 == picture).limit(1)
    ):
        storage.delete(picture_key(picture))
    if not session.scalar(select(Document.id).where(Document.sha256 == sha256).limit(1)):
        storage.delete(document_key(sha256))
    session.commit()
