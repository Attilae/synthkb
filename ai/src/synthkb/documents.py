"""Upload and review routes. Only the web app calls these, with a signed token."""

import hashlib
import tempfile
from datetime import datetime
from typing import Annotated, BinaryIO

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Request, Response
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    HttpUrl,
    StringConstraints,
    model_validator,
)
from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload, load_only
from starlette.concurrency import run_in_threadpool

from synthkb.auth import CurrentAdmin, CurrentUser, User
from synthkb.database import get_session
from synthkb.jobs import has_active_job
from synthkb.models import (
    Chunk,
    Document,
    DocumentStatus,
    IngestionJob,
    Item,
    ItemKind,
    Submission,
    SubmissionStatus,
)
from synthkb.storage import Storage, document_key, storage_from_env

MAX_UPLOAD_BYTES = 50 * 1024 * 1024
PDF_MAGIC = b"%PDF-"
INACTIVE = (DocumentStatus.REJECTED, DocumentStatus.WITHDRAWN)

router = APIRouter()
DatabaseSession = Annotated[Session, Depends(get_session)]
FileStorage = Annotated[Storage, Depends(storage_from_env)]
ShortText = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)
]
LongText = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)
]

FileName = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True,
        min_length=1,
        max_length=255,
        pattern=r"^[^\x00-\x1f\x7f]+$",
    ),
]


class UploadDetails(BaseModel):
    model_config = ConfigDict(extra="forbid")

    file_name: FileName | None = None
    item_id: int | None = None
    revision: ShortText | None = None
    language: ShortText = "en"
    source_url: HttpUrl | None = None
    rights_note: LongText | None = None


class NewItem(BaseModel):
    maker: ShortText
    name: ShortText
    kind: ItemKind


class Approval(BaseModel):
    """The item the admin confirmed: an existing one, a new one, or neither to
    keep the item chosen at upload."""

    model_config = ConfigDict(extra="forbid")

    item_id: int | None = None
    new_item: NewItem | None = None

    @model_validator(mode="after")
    def names_one_item(self) -> "Approval":
        if self.item_id is not None and self.new_item is not None:
            raise ValueError("give item_id or new_item, not both")
        return self


class Rejection(BaseModel):
    reason: LongText


class ReviewState(BaseModel):
    document_id: int
    submission_id: int | None = None
    item_id: int | None
    status: DocumentStatus


class ItemSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    maker: str
    name: str
    kind: ItemKind


class DocumentSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    status: DocumentStatus
    type: str
    file_name: str | None
    revision: str | None
    language: str
    source_url: str | None
    rights_note: str | None
    item: ItemSummary | None


class SubmissionSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    status: SubmissionStatus
    submitted_by: str
    created_at: datetime
    reviewed_by: str | None
    reason: str | None
    document: DocumentSummary


class SubmissionPage(BaseModel):
    submissions: list[SubmissionSummary]
    next_after: int | None = Field(
        description="Pass as `after` for the next page. Null on the last page."
    )


class UploadSummary(BaseModel):
    """What uploaders see of their own submission: not who reviewed it."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    created_at: datetime
    reason: str | None
    document: DocumentSummary


def error(status_code: int, code: str, **extra: object) -> HTTPException:
    return HTTPException(status_code=status_code, detail={"error": code, **extra})


async def receive_pdf(request: Request, file: BinaryIO) -> str:
    """Stream the body to `file`, checking it on the way. Returns its SHA-256."""
    content_type = request.headers.get("content-type", "").partition(";")[0]
    if content_type.strip().lower() != "application/pdf":
        raise error(415, "not_a_pdf")
    too_large = error(413, "file_too_large", max_bytes=MAX_UPLOAD_BYTES)
    declared = request.headers.get("content-length", "")
    if declared.isdecimal() and int(declared) > MAX_UPLOAD_BYTES:
        raise too_large
    digest = hashlib.sha256()
    size = 0
    async for part in request.stream():
        size += len(part)
        if size > MAX_UPLOAD_BYTES:
            raise too_large
        digest.update(part)
        file.write(part)
    file.seek(0)
    if file.read(len(PDF_MAGIC)) != PDF_MAGIC:
        raise error(415, "not_a_pdf")
    file.seek(0)
    return digest.hexdigest()


def check_duplicate(session: Session, sha256: str, user: User) -> None:
    document = session.scalar(
        select(Document).where(
            Document.sha256 == sha256, Document.status.not_in(INACTIVE)
        )
    )
    if document is None:
        return
    # Someone else's unpublished upload is not shown to other users.
    visible = (
        document.status is DocumentStatus.PUBLISHED
        or document.uploaded_by == user.id
        or user.role == "admin"
    )
    extra = {"document_id": document.id} if visible else {}
    raise error(409, "duplicate_file", **extra)


def store_upload(
    session: Session,
    storage: Storage,
    user: User,
    details: UploadDetails,
    file: BinaryIO,
    sha256: str,
) -> ReviewState:
    check_duplicate(session, sha256, user)
    if details.item_id is not None and session.get(Item, details.item_id) is None:
        raise error(404, "item_not_found")
    session.rollback()  # no open transaction while the file is sent

    # Stored before the row exists: a failure here leaves at most an unused
    # file, never a document without one.
    storage.put(document_key(sha256), file)

    document = Document(
        item_id=details.item_id,
        file_name=details.file_name,
        revision=details.revision,
        language=details.language,
        source_url=str(details.source_url) if details.source_url else None,
        rights_note=details.rights_note,
        sha256=sha256,
        uploaded_by=user.id,
    )
    submission = Submission(document=document, submitted_by=user.id)
    session.add(submission)
    try:
        session.commit()
    except IntegrityError:
        session.rollback()
        # The same file was uploaded at the same moment.
        check_duplicate(session, sha256, user)
        raise
    return ReviewState(
        document_id=document.id,
        submission_id=submission.id,
        item_id=document.item_id,
        status=document.status,
    )


@router.post("/documents", status_code=201)
async def upload_document(
    request: Request,
    user: CurrentUser,
    details: Annotated[UploadDetails, Query()],
    session: DatabaseSession,
    storage: FileStorage,
) -> ReviewState:
    """The body is the raw PDF, so an oversized one is cut off while it arrives."""
    with tempfile.TemporaryFile() as file:
        sha256 = await receive_pdf(request, file)
        return await run_in_threadpool(
            store_upload, session, storage, user, details, file, sha256
        )


@router.get("/items")
def list_items(user: CurrentUser, session: DatabaseSession) -> list[ItemSummary]:
    """Every item, to choose from when uploading or reviewing."""
    rows = session.scalars(
        select(Item)
        .options(load_only(Item.maker, Item.name, Item.kind))
        .order_by(func.lower(Item.maker), func.lower(Item.name))
    )
    return [ItemSummary.model_validate(row) for row in rows]


@router.get("/uploads")
def list_own_uploads(
    user: CurrentUser,
    session: DatabaseSession,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> list[UploadSummary]:
    """The caller's own submissions, newest first."""
    rows = session.scalars(
        select(Submission)
        .where(Submission.submitted_by == user.id)
        .options(joinedload(Submission.document).joinedload(Document.item))
        .order_by(Submission.id.desc())
        .limit(limit)
    )
    return [UploadSummary.model_validate(row) for row in rows]


@router.get("/submissions")
def list_submissions(
    admin: CurrentAdmin,
    session: DatabaseSession,
    status: SubmissionStatus = SubmissionStatus.PENDING_REVIEW,
    after: int | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> SubmissionPage:
    """Pending ones oldest first, so the longest-waiting upload is reviewed
    first. Reviewed ones newest first."""
    pending = status is SubmissionStatus.PENDING_REVIEW
    query = select(Submission).where(Submission.status == status)
    if after is not None:
        query = query.where(
            Submission.id > after if pending else Submission.id < after
        )
    rows = session.scalars(
        query
        .options(joinedload(Submission.document).joinedload(Document.item))
        .order_by(Submission.id if pending else Submission.id.desc())
        .limit(limit + 1)
    ).all()
    page = rows[:limit]
    return SubmissionPage(
        submissions=[SubmissionSummary.model_validate(row) for row in page],
        next_after=page[-1].id if len(rows) > limit else None,
    )


@router.get(
    "/documents/{document_id}/file",
    response_class=Response,
    responses={200: {"content": {"application/pdf": {}}}},
)
def view_document_file(
    document_id: int,
    admin: CurrentAdmin,
    session: DatabaseSession,
    storage: FileStorage,
) -> Response:
    """The original PDF, shown in the browser. The bucket itself stays private."""
    document = session.get(Document, document_id)
    if document is None:
        raise error(404, "document_not_found")
    key = document_key(document.sha256)
    session.rollback()  # no open transaction while the file is fetched
    return Response(
        storage.get(key),
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'inline; filename="document-{document_id}.pdf"',
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


def pending_submission(session: Session, submission_id: int) -> Submission:
    submission = session.get(Submission, submission_id, with_for_update=True)
    if submission is None:
        raise error(404, "submission_not_found")
    if submission.status is not SubmissionStatus.PENDING_REVIEW:
        raise error(409, "already_reviewed", status=submission.status)
    return submission


def confirmed_item(session: Session, approval: Approval, document: Document) -> int:
    if approval.new_item is not None:
        new = approval.new_item
        query = select(Item.id).where(
            func.lower(Item.maker) == func.lower(new.maker),
            func.lower(Item.name) == func.lower(new.name),
        )
        if (existing := session.scalar(query)) is not None:
            raise error(409, "item_exists", item_id=existing)
        item = Item(maker=new.maker, name=new.name, kind=new.kind)
        session.add(item)
        try:
            session.flush()
        except IntegrityError:
            session.rollback()
            raise error(
                409, "item_exists", item_id=session.scalar(query)
            ) from None
        return item.id
    item_id = approval.item_id if approval.item_id is not None else document.item_id
    if item_id is None:
        raise error(422, "item_required")
    if session.get(Item, item_id) is None:
        raise error(404, "item_not_found")
    return item_id


@router.post("/submissions/{submission_id}/approve")
def approve_submission(
    submission_id: int,
    admin: CurrentAdmin,
    session: DatabaseSession,
    approval: Annotated[Approval, Body(default_factory=Approval)],
) -> ReviewState:
    submission = pending_submission(session, submission_id)
    document = session.get_one(
        Document, submission.document_id, with_for_update=True
    )
    document.item_id = confirmed_item(session, approval, document)
    document.status = DocumentStatus.APPROVED
    submission.status = SubmissionStatus.APPROVED
    submission.reviewed_by = admin.id
    # Same transaction as the approval, so neither can happen without the other.
    session.add(IngestionJob(document_id=document.id))
    session.commit()
    return ReviewState(
        document_id=document.id,
        submission_id=submission.id,
        item_id=document.item_id,
        status=document.status,
    )


@router.post("/submissions/{submission_id}/reject")
def reject_submission(
    submission_id: int,
    admin: CurrentAdmin,
    session: DatabaseSession,
    rejection: Rejection,
) -> ReviewState:
    submission = pending_submission(session, submission_id)
    document = session.get_one(
        Document, submission.document_id, with_for_update=True
    )
    document.status = DocumentStatus.REJECTED
    submission.status = SubmissionStatus.REJECTED
    submission.reviewed_by = admin.id
    submission.reason = rejection.reason
    session.commit()
    return ReviewState(
        document_id=document.id,
        submission_id=submission.id,
        item_id=document.item_id,
        status=document.status,
    )


@router.post("/documents/{document_id}/ingest", status_code=202)
def rerun_ingestion(
    document_id: int, admin: CurrentAdmin, session: DatabaseSession
) -> ReviewState:
    """Retry a failed document, or rebuild the chunks of a published one."""
    document = session.get(Document, document_id, with_for_update=True)
    if document is None:
        raise error(404, "document_not_found")
    # Checked under the document lock, which every new job is created under.
    if has_active_job(session, document.id):
        raise error(409, "already_running")
    if document.status not in (DocumentStatus.FAILED, DocumentStatus.PUBLISHED):
        raise error(409, "not_ingestible", status=document.status)
    # A published document stays searchable; a failed one is waiting again.
    if document.status is DocumentStatus.FAILED:
        document.status = DocumentStatus.APPROVED
    session.add(IngestionJob(document_id=document.id))
    session.commit()
    return ReviewState(
        document_id=document.id, item_id=document.item_id, status=document.status
    )


@router.post("/documents/{document_id}/withdraw")
def withdraw_document(
    document_id: int,
    admin: CurrentAdmin,
    session: DatabaseSession,
    withdrawal: Rejection,
) -> ReviewState:
    """Take an approved manual out of search, answers and the catalog.

    Its text is deleted. The file is kept, and may be uploaded again. A running
    job notices the status and publishes nothing.
    """
    document = session.get(Document, document_id, with_for_update=True)
    if document is None:
        raise error(404, "document_not_found")
    if document.status in (*INACTIVE, DocumentStatus.PENDING_REVIEW):
        raise error(409, "not_withdrawable", status=document.status)
    document.status = DocumentStatus.WITHDRAWN
    document.withdrawn_by = admin.id
    session.execute(delete(Chunk).where(Chunk.document_id == document.id))
    session.execute(
        update(Submission)
        .where(
            Submission.document_id == document.id,
            Submission.status == SubmissionStatus.APPROVED,
        )
        .values(reason=withdrawal.reason)
    )
    session.commit()
    return ReviewState(
        document_id=document.id, item_id=document.item_id, status=document.status
    )
