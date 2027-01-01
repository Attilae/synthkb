"""The job queue: approved document in, published chunks and draft specs out.

Publishing a document queues a second job that extracts its specs, so a failing
model never holds back a manual. A document has at most one active job of each
kind. A worker holds a job through a lease, and
`attempts` tells workers apart: one that lost its lease can no longer write.
"""

import hashlib
import logging
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from datetime import timedelta

from sqlalchemy import Engine, and_, delete, func, or_, select, update
from sqlalchemy.orm import Session

from synthkb.chunk import Chunking, chunk_pages, with_item_name
from synthkb.embed import (
    BATCH_SIZE,
    Embedders,
    embed_documents,
    is_invalid_request,
)
from synthkb.extract import ManualPage, validate_extracted
from synthkb.models import (
    Chunk,
    Document,
    DocumentStatus,
    ExpenseKind,
    IngestionJob,
    Item,
    JobKind,
    JobStatus,
)
from synthkb.parse import ParseError, parse_pdf
from synthkb.requests import fulfil_matching
from synthkb.search import published_chunks
from synthkb.specs import ItemSpecs
from synthkb.spending import can_spend
from synthkb.storage import Storage, document_key

MAX_ATTEMPTS = 3
LEASE = timedelta(minutes=15)
RETRY_DELAY = timedelta(seconds=30)
ACTIVE = (JobStatus.QUEUED, JobStatus.RUNNING)

# Reads specs from a manual's pages. None when no provider is configured.
SpecsReader = Callable[[list[ManualPage]], object]

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class Claim:
    job_id: int
    kind: JobKind
    document_id: int
    sha256: str
    attempt: int
    chunking: Chunking
    item_id: int | None
    # Maker and name.
    item: str


def has_active_job(
    session: Session, document_id: int, kind: JobKind = JobKind.INGEST
) -> bool:
    query = select(IngestionJob.id).where(
        IngestionJob.document_id == document_id,
        IngestionJob.kind == kind,
        IngestionJob.status.in_(ACTIVE),
    )
    return session.scalar(query) is not None


def chunking_of(document: Document) -> Chunking:
    if document.chunk_characters is None or document.chunk_overlap is None:
        return Chunking()
    return Chunking(
        characters=document.chunk_characters, overlap=document.chunk_overlap
    )


def _fail(job: IngestionJob, document: Document, error: str) -> None:
    job.status = JobStatus.FAILED
    job.error = error
    # A published document whose rerun failed keeps its current chunks.
    if document.status is DocumentStatus.PROCESSING:
        document.status = DocumentStatus.FAILED


def claim_job(
    session: Session, kinds: tuple[JobKind, ...] = tuple(JobKind)
) -> Claim | None:
    """Jobs of other kinds are left waiting."""
    now = func.now()
    query = (
        select(IngestionJob)
        .where(
            IngestionJob.kind.in_(kinds),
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
        # Publishing comes first: extraction is slow, and nobody can search yet.
        .order_by(IngestionJob.kind, IngestionJob.run_after, IngestionJob.id)
        .limit(1)
        .with_for_update(skip_locked=True)
    )
    while job := session.scalar(query):
        document = session.get_one(Document, job.document_id, with_for_update=True)
        item = document.item
        published = document.status is DocumentStatus.PUBLISHED
        if document.status in (DocumentStatus.WITHDRAWN, DocumentStatus.REJECTED) or (
            job.kind is JobKind.SPECS and not published
        ):
            _fail(job, document, f"document is {document.status}")
        elif job.attempts >= MAX_ATTEMPTS:
            _fail(job, document, "worker stopped before finishing")
        else:
            job.status = JobStatus.RUNNING
            job.attempts += 1
            job.locked_until = now + LEASE
            # A rerun of a published document stays searchable meanwhile.
            if not published:
                document.status = DocumentStatus.PROCESSING
            claim = Claim(
                job.id,
                job.kind,
                document.id,
                document.sha256,
                job.attempts,
                chunking_of(document),
                document.item_id,
                f"{item.maker} {item.name}" if item else "",
            )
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


def read_manual(claim: Claim, storage: Storage) -> list[ManualPage]:
    data = storage.get(document_key(claim.sha256))
    if hashlib.sha256(data).hexdigest() != claim.sha256:
        raise ParseError("stored file does not match its SHA-256")
    return parse_pdf(data)


def build_chunks(
    claim: Claim, storage: Storage, embedders: Embedders
) -> list[Chunk]:
    parts = chunk_pages(read_manual(claim, storage), claim.chunking)
    texts = [with_item_name(claim.item, part.text) for part in parts]
    vectors = embed_documents(embedders, texts)
    return [
        Chunk(
            document_id=claim.document_id,
            position=position,
            page=part.page,
            text=part.text,
            **{column: rows[position] for column, rows in vectors.items()},
        )
        for position, part in enumerate(parts)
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
        if document.item_id != claim.item_id:
            # Moved meanwhile, so the vectors carry the wrong name.
            for chunk in chunks:
                chunk.embedding = chunk.openai_embedding = None
        session.add_all(chunks)
        document.status = DocumentStatus.PUBLISHED
        fulfil_matching(session, document.item_id)
        job.status = JobStatus.SUCCEEDED
        job.error = None
        # Extraction costs money, so a rerun does not repeat it.
        if document.extracted_specs is None and not has_active_job(
            session, document.id, JobKind.SPECS
        ):
            session.add(IngestionJob(document_id=document.id, kind=JobKind.SPECS))
    session.commit()


def save_specs(session: Session, claim: Claim, specs: ItemSpecs) -> None:
    """Keep the draft for an admin. The item's own specs are not touched."""
    held = _held(session, claim)
    if held is None:
        return
    job, document = held
    document.extracted_specs = specs.model_dump(mode="json")
    job.status = JobStatus.SUCCEEDED
    job.error = None
    session.commit()


def record_failure(session: Session, claim: Claim, exc: Exception) -> None:
    held = _held(session, claim)
    if held is None:
        return
    job, document = held
    error = f"{type(exc).__name__}: {exc}"[:500]
    # Retrying cannot fix an unreadable file or an invalid request.
    permanent = isinstance(exc, ParseError) or is_invalid_request(exc)
    if permanent or claim.attempt >= MAX_ATTEMPTS:
        _fail(job, document, error)
    else:
        job.status = JobStatus.QUEUED
        job.error = error
        job.run_after = func.now() + RETRY_DELAY * 2 ** (claim.attempt - 1)
    session.commit()


def run_next_job(
    engine: Engine,
    storage: Storage,
    embedders: Embedders,
    read_specs: SpecsReader | None = None,
) -> bool:
    """Run one job if one is due. No transaction is open during the slow part.

    Without `read_specs`, extraction jobs wait for a worker that has one. They
    also wait when the daily spending limit is reached.
    """
    with Session(engine) as session:
        extract = read_specs and can_spend(session, ExpenseKind.SPECS)
        kinds = tuple(JobKind) if extract else (JobKind.INGEST,)
        claim = claim_job(session, kinds)
    if claim is None:
        return False
    try:
        if read_specs and claim.kind is JobKind.SPECS:
            pages = read_manual(claim, storage)
            specs = validate_extracted(read_specs(pages), pages)
            with Session(engine) as session:
                save_specs(session, claim, specs)
            logger.info("job %s: extracted specs", claim.job_id)
        else:
            chunks = build_chunks(claim, storage, embedders)
            with Session(engine) as session:
                publish(session, claim, chunks)
            logger.info("job %s: finished with %s chunks", claim.job_id, len(chunks))
    except Exception as exc:
        logger.warning("job %s: attempt %s failed: %r", claim.job_id, claim.attempt, exc)
        with Session(engine) as session:
            record_failure(session, claim, exc)
    return True


def fill_embeddings(
    engine: Engine, embedders: Embedders, *, again: bool = False
) -> Iterator[bool]:
    """Embed published chunks that a provider missed, one batch per step.

    Chunks lack a vector when the provider was down during ingestion or was added
    later, or when their manual moved to another item. With `again`, chunks that
    have one get a new one. The caller can run waiting jobs between steps.
    """
    for name, embedder in embedders.items():
        column = getattr(Chunk, name)
        after = 0
        while True:
            with Session(engine) as session:
                query = published_chunks(
                    Chunk.id, Chunk.text, Document.item_id, Item.maker, Item.name
                ).join(Item, Item.id == Document.item_id)
                if not again:
                    query = query.where(column.is_(None))
                rows = session.execute(
                    query.where(Chunk.id > after).order_by(Chunk.id).limit(BATCH_SIZE)
                ).all()
            if not rows:
                break
            after = rows[-1].id
            try:
                vectors = embedder.embed_documents(
                    [with_item_name(f"{row.maker} {row.name}", row.text) for row in rows]
                )
                with Session(engine) as session:
                    # A rerun may have replaced these chunks, or the manual moved
                    # to another item. Ids are never reused, so that updates nothing.
                    for row, vector in zip(rows, vectors, strict=True):
                        session.execute(
                            update(Chunk)
                            .where(
                                Chunk.id == row.id,
                                Chunk.document_id == Document.id,
                                Document.item_id == row.item_id,
                            )
                            .values({name: vector})
                            .execution_options(synchronize_session=False)
                        )
                    session.commit()
                logger.info("%s: filled in %s chunks", name, len(rows))
            except Exception as exc:
                logger.warning("%s: could not fill in chunks: %r", name, exc)
                # Later batches may still work if only these texts were refused.
                if not is_invalid_request(exc):
                    break
            yield True
