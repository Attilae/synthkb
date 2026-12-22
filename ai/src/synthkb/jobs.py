"""The ingestion queue: approved document in, published chunks out.

A document has at most one active job. A worker holds a job through a lease, and
`attempts` tells workers apart: one that lost its lease can no longer write.
"""

import hashlib
import logging
from dataclasses import dataclass
from datetime import timedelta

import httpx
from sqlalchemy import Engine, and_, delete, func, or_, select
from sqlalchemy.orm import Session

from synthkb.chunk import chunk_pages
from synthkb.embed import Embedder
from synthkb.models import (
    Chunk,
    Document,
    DocumentStatus,
    IngestionJob,
    JobStatus,
)
from synthkb.parse import ParseError, parse_pdf
from synthkb.storage import Storage, document_key

MAX_ATTEMPTS = 3
LEASE = timedelta(minutes=15)
RETRY_DELAY = timedelta(seconds=30)
ACTIVE = (JobStatus.QUEUED, JobStatus.RUNNING)

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class Claim:
    job_id: int
    document_id: int
    sha256: str
    attempt: int


def has_active_job(session: Session, document_id: int) -> bool:
    query = select(IngestionJob.id).where(
        IngestionJob.document_id == document_id, IngestionJob.status.in_(ACTIVE)
    )
    return session.scalar(query) is not None


def _fail(job: IngestionJob, document: Document, error: str) -> None:
    job.status = JobStatus.FAILED
    job.error = error
    # A published document whose rerun failed keeps its current chunks.
    if document.status is DocumentStatus.PROCESSING:
        document.status = DocumentStatus.FAILED


def claim_job(session: Session) -> Claim | None:
    now = func.now()
    query = (
        select(IngestionJob)
        .where(
            or_(
                and_(
                    IngestionJob.status == JobStatus.QUEUED,
                    IngestionJob.run_after <= now,
                ),
                and_(
                    IngestionJob.status == JobStatus.RUNNING,
                    IngestionJob.locked_until < now,
                ),
            )
        )
        .order_by(IngestionJob.run_after, IngestionJob.id)
        .limit(1)
        .with_for_update(skip_locked=True)
    )
    while job := session.scalar(query):
        document = session.get_one(Document, job.document_id, with_for_update=True)
        if document.status in (DocumentStatus.WITHDRAWN, DocumentStatus.REJECTED):
            _fail(job, document, f"document is {document.status}")
        elif job.attempts >= MAX_ATTEMPTS:
            _fail(job, document, "worker stopped before finishing")
        else:
            job.status = JobStatus.RUNNING
            job.attempts += 1
            job.locked_until = now + LEASE
            # A rerun of a published document stays searchable meanwhile.
            if document.status is not DocumentStatus.PUBLISHED:
                document.status = DocumentStatus.PROCESSING
            claim = Claim(job.id, document.id, document.sha256, job.attempts)
            session.commit()
            return claim
        session.commit()
    return None


def _held(session: Session, claim: Claim) -> tuple[IngestionJob, Document] | None:
    """Lock the job and document, or None if another worker took over."""
    job = session.scalar(
        select(IngestionJob)
        .where(
            IngestionJob.id == claim.job_id,
            IngestionJob.status == JobStatus.RUNNING,
            IngestionJob.attempts == claim.attempt,
        )
        .with_for_update()
    )
    if job is None:
        logger.warning("job %s: lost its lease, result dropped", claim.job_id)
        return None
    return job, session.get_one(Document, claim.document_id, with_for_update=True)


def build_chunks(claim: Claim, storage: Storage, embedder: Embedder) -> list[Chunk]:
    data = storage.get(document_key(claim.sha256))
    if hashlib.sha256(data).hexdigest() != claim.sha256:
        raise ParseError("stored file does not match its SHA-256")
    parts = chunk_pages(parse_pdf(data))
    vectors = embedder.embed_documents([part.text for part in parts])
    return [
        Chunk(
            document_id=claim.document_id,
            position=position,
            page=part.page,
            text=part.text,
            embedding=vector,
        )
        for position, (part, vector) in enumerate(zip(parts, vectors, strict=True))
    ]


def publish(session: Session, claim: Claim, chunks: list[Chunk]) -> None:
    """Replace the document's chunks and publish it in one transaction."""
    held = _held(session, claim)
    if held is None:
        return
    job, document = held
    if document.status not in (DocumentStatus.PROCESSING, DocumentStatus.PUBLISHED):
        _fail(job, document, f"document is {document.status}")
    else:
        session.execute(delete(Chunk).where(Chunk.document_id == document.id))
        session.add_all(chunks)
        document.status = DocumentStatus.PUBLISHED
        job.status = JobStatus.SUCCEEDED
        job.error = None
    session.commit()


def record_failure(session: Session, claim: Claim, exc: Exception) -> None:
    held = _held(session, claim)
    if held is None:
        return
    job, document = held
    error = f"{type(exc).__name__}: {exc}"[:500]
    # Retrying cannot fix an unreadable file or a request Voyage calls invalid.
    permanent = isinstance(exc, ParseError) or (
        isinstance(exc, httpx.HTTPStatusError) and exc.response.status_code == 400
    )
    if permanent or claim.attempt >= MAX_ATTEMPTS:
        _fail(job, document, error)
    else:
        job.status = JobStatus.QUEUED
        job.error = error
        job.run_after = func.now() + RETRY_DELAY * 2 ** (claim.attempt - 1)
    session.commit()


def run_next_job(engine: Engine, storage: Storage, embedder: Embedder) -> bool:
    """Run one job if one is due. No transaction is open during the slow part."""
    with Session(engine) as session:
        claim = claim_job(session)
    if claim is None:
        return False
    try:
        chunks = build_chunks(claim, storage, embedder)
        with Session(engine) as session:
            publish(session, claim, chunks)
        logger.info("job %s: finished with %s chunks", claim.job_id, len(chunks))
    except Exception as exc:
        logger.warning("job %s: attempt %s failed: %r", claim.job_id, claim.attempt, exc)
        with Session(engine) as session:
            record_failure(session, claim, exc)
    return True
