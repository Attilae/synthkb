from datetime import datetime
from enum import StrEnum
from typing import Any

from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    Computed,
    DateTime,
    Enum,
    ForeignKey,
    Identity,
    Index,
    Integer,
    MetaData,
    Text,
    UniqueConstraint,
    func,
    select,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, TSVECTOR
from sqlalchemy.orm import (
    DeclarativeBase,
    Mapped,
    column_property,
    mapped_column,
    relationship,
)

EMBEDDING_DIMENSIONS = 1024


class ItemKind(StrEnum):
    SYNTH = "synth"
    MODULE = "module"
    OTHER = "other"


class ModuleFunction(StrEnum):
    """What a module does. Their names for people are in web/lib/functions.ts."""

    ATTENUATOR = "attenuator"
    CLOCK = "clock"
    CONTROLLER = "controller"
    DELAY = "delay"
    DISTORTION = "distortion"
    DRUM = "drum"
    EFFECT = "effect"
    ENVELOPE = "envelope"
    FILTER = "filter"
    IO = "io"
    LFO = "lfo"
    LOGIC = "logic"
    MIDI = "midi"
    MIXER = "mixer"
    MULTI = "multi"
    MULTIPLE = "multiple"
    OSCILLATOR = "oscillator"
    QUANTIZER = "quantizer"
    RANDOM = "random"
    RESONATOR = "resonator"
    REVERB = "reverb"
    SAMPLER = "sampler"
    SCOPE = "scope"
    SEQUENCER = "sequencer"
    SWITCH = "switch"
    UTILITY = "utility"
    VCA = "vca"
    VOICE = "voice"


class DocumentStatus(StrEnum):
    PENDING_REVIEW = "pending_review"
    APPROVED = "approved"
    PROCESSING = "processing"
    PUBLISHED = "published"
    REJECTED = "rejected"
    FAILED = "failed"
    WITHDRAWN = "withdrawn"


class ExpenseKind(StrEnum):
    ANSWER = "answer"
    VISITOR_ANSWER = "visitor_answer"
    SPECS = "specs"
    DETAILS = "details"
    RESEARCH = "research"
    PATCHES = "patches"
    WEB_RESEARCH = "web_research"
    ASSISTANT_SEARCH = "assistant_search"


class SubmissionStatus(StrEnum):
    """The review decision. Ingestion progress lives on the document."""

    PENDING_REVIEW = "pending_review"
    APPROVED = "approved"
    REJECTED = "rejected"


class RequestStatus(StrEnum):
    OPEN = "open"
    ACCEPTED = "accepted"
    FULFILLED = "fulfilled"
    DECLINED = "declined"
    DUPLICATE = "duplicate"


class JobStatus(StrEnum):
    QUEUED = "queued"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"


class AnswerStatus(StrEnum):
    PENDING = "pending"
    ANSWERED = "answered"
    NOT_FOUND = "not_found"
    FAILED = "failed"


class ResearchStatus(StrEnum):
    RUNNING = "running"
    # For the person to approve values.
    WAITING = "waiting"
    # Stopped partway, and can go on.
    PAUSED = "paused"
    ANSWERED = "answered"
    NOT_FOUND = "not_found"
    FAILED = "failed"
    # Nobody went on for a week, and the saved steps are gone.
    EXPIRED = "expired"


class PatchStatus(StrEnum):
    PENDING = "pending"
    READY = "ready"
    # The manuals do not describe enough jacks to suggest something.
    NOT_FOUND = "not_found"
    FAILED = "failed"


class JobKind(StrEnum):
    INGEST = "ingest"
    SPECS = "specs"


def text_enum(enum: type[StrEnum], name: str) -> Enum:
    """Store enum values as text with a CHECK, not a native Postgres enum."""
    return Enum(
        enum,
        name=name,
        native_enum=False,
        create_constraint=True,
        length=32,
        values_callable=lambda members: [member.value for member in members],
    )


class Base(DeclarativeBase):
    metadata = MetaData(
        naming_convention={
            "ix": "ix_%(table_name)s_%(column_0_name)s",
            "uq": "uq_%(table_name)s_%(column_0_name)s",
            "ck": "ck_%(table_name)s_%(constraint_name)s",
            "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
            "pk": "pk_%(table_name)s",
        }
    )
    type_annotation_map = {str: Text, datetime: DateTime(timezone=True)}


class Record:
    id: Mapped[int] = mapped_column(
        BigInteger, Identity(always=True), primary_key=True, sort_order=-1
    )
    created_at: Mapped[datetime] = mapped_column(
        server_default=func.now(), sort_order=100
    )


class Updated:
    updated_at: Mapped[datetime] = mapped_column(
        server_default=func.now(), onupdate=func.now(), sort_order=101
    )


# User ids (*_by, user_id) are Better Auth ids. They have no foreign key because Better
# Auth owns its tables and Alembic must not depend on them.


class Item(Record, Updated, Base):
    __tablename__ = "items"

    maker: Mapped[str]
    name: Mapped[str]
    kind: Mapped[ItemKind] = mapped_column(text_enum(ItemKind, "kind"))
    aliases: Mapped[list[str]] = mapped_column(
        ARRAY(Text), server_default=text("'{}'")
    )
    # At most two ModuleFunction values, the main one first. Only for modules.
    functions: Mapped[list[str]] = mapped_column(
        ARRAY(Text), server_default=text("'{}'")
    )
    # A dumped synthkb.specs.ItemSpecs. Always confirmed by an admin: what a model
    # extracted stays in Document.extracted_specs until then.
    specs: Mapped[dict[str, Any] | None] = mapped_column(JSONB(none_as_null=True))
    specs_verified_by: Mapped[str | None]
    # The manual that the page numbers in `specs` refer to.
    specs_document_id: Mapped[int | None] = mapped_column(
        ForeignKey(
            "documents.id", name="fk_items_specs_document_id_documents", use_alter=True
        )
    )

    # Cut from this manual by an admin's choice; see pictures.py.
    picture_sha256: Mapped[str | None]
    picture_document_id: Mapped[int | None] = mapped_column(
        ForeignKey(
            "documents.id", name="fk_items_picture_document_id_documents", use_alter=True
        )
    )

    documents: Mapped[list["Document"]] = relationship(
        back_populates="item", foreign_keys="Document.item_id"
    )

    __table_args__ = (
        CheckConstraint(
            "num_nulls(specs, specs_verified_by, specs_document_id) IN (0, 3)",
            name="specs_are_verified",
        ),
        CheckConstraint(
            "num_nulls(picture_sha256, picture_document_id) IN (0, 2)",
            name="picture_has_document",
        ),
        CheckConstraint(
            "functions <@ ARRAY["
            + ", ".join(f"'{function.value}'" for function in ModuleFunction)
            + "]",
            name="functions",
        ),
        CheckConstraint(
            "cardinality(functions) < 2 OR"
            " (cardinality(functions) = 2 AND functions[1] <> functions[2])",
            name="two_functions",
        ),
        CheckConstraint(
            "kind = 'module' OR functions = '{}'", name="only_modules_have_functions"
        ),
        Index(
            "uq_items_maker_name", text("lower(maker)"), text("lower(name)"), unique=True
        ),
        Index("ix_items_aliases", "aliases", postgresql_using="gin"),
    )


class Document(Record, Updated, Base):
    __tablename__ = "documents"

    # Null until an admin confirms which item an upload belongs to.
    item_id: Mapped[int | None] = mapped_column(ForeignKey("items.id"), index=True)
    type: Mapped[str] = mapped_column(server_default="manual")
    revision: Mapped[str | None]
    language: Mapped[str] = mapped_column(server_default="en")
    # As the uploader named it. Shown to them and admins, never used as a path.
    file_name: Mapped[str | None]
    sha256: Mapped[str]
    status: Mapped[DocumentStatus] = mapped_column(
        text_enum(DocumentStatus, "status"),
        server_default=DocumentStatus.PENDING_REVIEW.value,
        index=True,
    )
    source_url: Mapped[str | None]
    rights_note: Mapped[str | None]
    uploaded_by: Mapped[str]
    # A model's unchecked reading of the manual, for an admin to confirm.
    extracted_specs: Mapped[dict[str, Any] | None] = mapped_column(
        JSONB(none_as_null=True)
    )
    # Set once an admin has confirmed these specs or decided not to use them.
    specs_reviewed_by: Mapped[str | None]
    # The reason is on the submission, where the uploader sees it.
    withdrawn_by: Mapped[str | None]
    # A synthkb.chunk.Chunking that an admin chose. Null for the defaults.
    chunk_characters: Mapped[int | None]
    chunk_overlap: Mapped[int | None]

    item: Mapped[Item | None] = relationship(
        back_populates="documents", foreign_keys=[item_id]
    )
    chunks: Mapped[list["Chunk"]] = relationship(
        back_populates="document", cascade="all, delete-orphan", passive_deletes=True
    )
    submissions: Mapped[list["Submission"]] = relationship(back_populates="document")

    __table_args__ = (
        CheckConstraint("sha256 ~ '^[0-9a-f]{64}$'", name="sha256_hex"),
        CheckConstraint(
            "status <> 'published' OR item_id IS NOT NULL", name="published_has_item"
        ),
        CheckConstraint(
            "num_nulls(chunk_characters, chunk_overlap) IN (0, 2)"
            " AND chunk_overlap >= 0 AND chunk_overlap * 4 <= chunk_characters",
            name="chunking",
        ),
        # A rejected or withdrawn file may be uploaded again.
        Index(
            "uq_documents_sha256_active",
            "sha256",
            unique=True,
            postgresql_where=text("status NOT IN ('rejected', 'withdrawn')"),
        ),
    )


class Chunk(Record, Base):
    __tablename__ = "chunks"

    document_id: Mapped[int] = mapped_column(
        ForeignKey("documents.id", ondelete="CASCADE")
    )
    # Order within the document. Unique, so chunks can never be stored twice.
    position: Mapped[int]
    page: Mapped[int]
    section: Mapped[str | None]
    text: Mapped[str]
    # Voyage and OpenAI vectors cannot be compared, so each has its own column.
    # Either is null until its provider has embedded the chunk.
    embedding: Mapped[Any | None] = mapped_column(Vector(EMBEDDING_DIMENSIONS))
    openai_embedding: Mapped[Any | None] = mapped_column(Vector(EMBEDDING_DIMENSIONS))
    search_vector: Mapped[Any] = mapped_column(
        TSVECTOR,
        Computed(
            "to_tsvector('english'::regconfig, coalesce(section, '') || ' ' || text)",
            persisted=True,
        ),
        nullable=False,
    )

    document: Mapped[Document] = relationship(back_populates="chunks")

    __table_args__ = (
        UniqueConstraint(
            "document_id", "position", name="uq_chunks_document_id_position"
        ),
        CheckConstraint("page >= 1", name="page_positive"),
        Index("ix_chunks_search_vector", "search_vector", postgresql_using="gin"),
        Index(
            "ix_chunks_embedding",
            "embedding",
            postgresql_using="hnsw",
            postgresql_ops={"embedding": "vector_cosine_ops"},
        ),
        Index(
            "ix_chunks_openai_embedding",
            "openai_embedding",
            postgresql_using="hnsw",
            postgresql_ops={"openai_embedding": "vector_cosine_ops"},
        ),
    )


class IngestionJob(Record, Updated, Base):
    """One request to publish a document, or to extract specs from a published one."""

    __tablename__ = "ingestion_jobs"

    document_id: Mapped[int] = mapped_column(
        ForeignKey("documents.id", ondelete="CASCADE"), index=True
    )
    kind: Mapped[JobKind] = mapped_column(
        text_enum(JobKind, "kind"), server_default=JobKind.INGEST.value
    )
    status: Mapped[JobStatus] = mapped_column(
        text_enum(JobStatus, "status"), server_default=JobStatus.QUEUED.value
    )
    attempts: Mapped[int] = mapped_column(server_default=text("0"))
    run_after: Mapped[datetime] = mapped_column(server_default=func.now())
    # Another worker may take over a running job after this time.
    locked_until: Mapped[datetime | None]
    error: Mapped[str | None]

    __table_args__ = (
        CheckConstraint(
            "status <> 'running' OR locked_until IS NOT NULL", name="running_has_lease"
        ),
        Index(
            "uq_ingestion_jobs_document_id_active",
            "document_id",
            "kind",
            unique=True,
            postgresql_where=text("status IN ('queued', 'running')"),
        ),
    )


class Submission(Record, Updated, Base):
    __tablename__ = "submissions"

    document_id: Mapped[int] = mapped_column(ForeignKey("documents.id"), index=True)
    submitted_by: Mapped[str] = mapped_column(index=True)
    status: Mapped[SubmissionStatus] = mapped_column(
        text_enum(SubmissionStatus, "status"),
        server_default=SubmissionStatus.PENDING_REVIEW.value,
        index=True,
    )
    reviewed_by: Mapped[str | None]
    reason: Mapped[str | None]

    document: Mapped[Document] = relationship(back_populates="submissions")

    __table_args__ = (
        CheckConstraint(
            "(status = 'pending_review') = (reviewed_by IS NULL)",
            name="decision_has_reviewer",
        ),
        CheckConstraint(
            "status <> 'rejected' OR reason IS NOT NULL", name="rejection_has_reason"
        ),
    )


class Answer(Record, Base):
    """A question and what the manuals say about it. Only its asker sees it."""

    __tablename__ = "answers"

    user_id: Mapped[str]
    question: Mapped[str]
    status: Mapped[AnswerStatus] = mapped_column(
        text_enum(AnswerStatus, "status"), server_default=AnswerStatus.PENDING.value
    )
    title: Mapped[str | None]
    # Dumped synthkb.answers.Point objects, checked against their sources.
    points: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, server_default=text("'[]'")
    )
    # Not foreign keys: a rerun of a manual replaces its chunks.
    cited_chunk_ids: Mapped[list[int]] = mapped_column(
        ARRAY(BigInteger), server_default=text("'{}'")
    )
    # Items whose manuals were searched, for links when there is no answer.
    item_ids: Mapped[list[int]] = mapped_column(
        ARRAY(BigInteger), server_default=text("'{}'")
    )
    model: Mapped[str | None]
    prompt_version: Mapped[int | None]
    cost: Mapped[float | None]
    latency_ms: Mapped[int | None]
    helpful: Mapped[bool | None]
    # Keyed hash of the network address, only for visitors without an account. The
    # worker erases it after a day; see forget_addresses() in answers.py.
    visitor_address: Mapped[str | None]

    __table_args__ = (
        CheckConstraint(
            "(status = 'answered') = (title IS NOT NULL)", name="answered_has_title"
        ),
        # For counting someone's questions of the last day.
        Index("ix_answers_user_id_created_at", "user_id", "created_at"),
        Index(
            "ix_answers_visitor_address_created_at",
            "visitor_address",
            "created_at",
            postgresql_where=text("visitor_address IS NOT NULL"),
        ),
    )


class ResearchRun(Record, Base):
    """A question for the research agent; see research_runs.py. Only its asker sees it.

    What the page shows. The state of an unfinished run is in LangGraph's own tables.
    """

    __tablename__ = "research_runs"

    user_id: Mapped[str]
    question: Mapped[str]
    status: Mapped[ResearchStatus] = mapped_column(
        text_enum(ResearchStatus, "status"),
        server_default=ResearchStatus.RUNNING.value,
    )
    # Raised whenever the run goes on. Whoever holds an older value must not write.
    attempt: Mapped[int] = mapped_column(server_default=text("1"))
    # How often it went on after stopping by itself, which can cost money each time.
    continued: Mapped[int] = mapped_column(server_default=text("0"))
    touched_at: Mapped[datetime] = mapped_column(server_default=func.now())
    # Dumped research_runs.Step objects.
    log: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, server_default=text("'[]'")
    )
    # Dumped research.Proposal and research.Decided objects.
    pending: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, server_default=text("'[]'")
    )
    decided: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, server_default=text("'[]'")
    )
    title: Mapped[str | None]
    # Dumped answers.Point objects.
    points: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, server_default=text("'[]'")
    )
    # Dumped web_research.WebPoint objects, when the answer is from the web.
    web_points: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, server_default=text("'[]'")
    )
    # A dumped rack.RackReport.
    report: Mapped[dict[str, Any] | None] = mapped_column(JSONB(none_as_null=True))
    cost: Mapped[float] = mapped_column(server_default=text("0"))
    model: Mapped[str | None]

    __table_args__ = (
        CheckConstraint(
            "(status = 'answered') = (title IS NOT NULL)", name="answered_has_title"
        ),
        Index("ix_research_runs_user_id_created_at", "user_id", "created_at"),
        # One at a time per person, also when two requests arrive together.
        Index(
            "uq_research_runs_running",
            "user_id",
            unique=True,
            postgresql_where=text("status = 'running'"),
        ),
    )


class SavedRack(Record, Updated, Base):
    """Someone's modules, and the case and supply they are in; see racks.py."""

    __tablename__ = "racks"

    user_id: Mapped[str] = mapped_column(index=True)
    name: Mapped[str]
    # Dumped rack.Pick objects, each item once. Not foreign keys, like the item ids
    # of answers: a manual can be withdrawn while its module is in a rack.
    modules: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
    # The fields of rack.Rack. Null is not known.
    row_hp: Mapped[list[int] | None] = mapped_column(ARRAY(Integer))
    plus_12v_ma: Mapped[float | None]
    minus_12v_ma: Mapped[float | None]
    plus_5v_ma: Mapped[float | None]


class PatchSuggestion(Record, Base):
    """Patches a model suggested for a rack; see patches.py. Only its asker sees it."""

    __tablename__ = "patch_suggestions"

    user_id: Mapped[str]
    # Null once the rack is deleted. The row then only counts towards the daily limit.
    rack_id: Mapped[int | None] = mapped_column(
        ForeignKey("racks.id", ondelete="SET NULL"), index=True
    )
    goal: Mapped[str | None]
    status: Mapped[PatchStatus] = mapped_column(
        text_enum(PatchStatus, "status"), server_default=PatchStatus.PENDING.value
    )
    # Dumped patches.Patch objects, checked against the manuals.
    patches: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, server_default=text("'[]'")
    )
    # Modules of the rack whose manuals were not read for this.
    left_out: Mapped[list[int]] = mapped_column(
        ARRAY(BigInteger), server_default=text("'{}'")
    )
    model: Mapped[str | None]
    prompt_version: Mapped[int | None]
    cost: Mapped[float | None]

    __table_args__ = (
        # For counting someone's suggestions of the last day.
        Index("ix_patch_suggestions_user_id_created_at", "user_id", "created_at"),
    )


class Expense(Record, Base):
    """What one call to a model cost in US dollars; see spending.py."""

    __tablename__ = "expenses"

    kind: Mapped[ExpenseKind] = mapped_column(text_enum(ExpenseKind, "kind"))
    cost: Mapped[float]

    __table_args__ = (
        CheckConstraint("cost >= 0", name="cost_not_negative"),
        Index("ix_expenses_created_at", "created_at"),
    )


class AssistantCall(Record, Base):
    """A tool that an assistant used, only to count it; see assistants.py.

    Never what was asked. The worker deletes it after a day.
    """

    __tablename__ = "assistant_calls"

    user_id: Mapped[str]
    tool: Mapped[str]

    __table_args__ = (
        Index("ix_assistant_calls_user_id_created_at", "user_id", "created_at"),
    )


class ManualReading(Record, Base):
    """What a model read from a PDF to fill in the forms; see details.py.

    By hash, because the file is read before it is uploaded.
    """

    __tablename__ = "manual_readings"

    sha256: Mapped[str] = mapped_column(index=True)
    read_by: Mapped[str]
    # A dumped synthkb.details.ManualDetails. Null until the model has answered.
    details: Mapped[dict[str, Any] | None] = mapped_column(JSONB(none_as_null=True))

    __table_args__ = (
        # For counting someone's readings of the last day.
        Index("ix_manual_readings_read_by_created_at", "read_by", "created_at"),
    )


class Request(Record, Updated, Base):
    __tablename__ = "requests"

    maker: Mapped[str]
    name: Mapped[str]
    status: Mapped[RequestStatus] = mapped_column(
        text_enum(RequestStatus, "status"),
        server_default=RequestStatus.OPEN.value,
        index=True,
    )
    merged_into: Mapped[int | None] = mapped_column(
        ForeignKey("requests.id"), index=True
    )
    requested_by: Mapped[str] = mapped_column(index=True)
    # What fulfilled it.
    item_id: Mapped[int | None] = mapped_column(ForeignKey("items.id"), index=True)
    # Why it was declined.
    reason: Mapped[str | None]
    reviewed_by: Mapped[str | None]
    # Equal for "0-Coast" and "0coast". A plus stays: Tracker+ is not Tracker.
    # requests.match_key() is the same expression.
    match_key: Mapped[str] = mapped_column(
        Computed(
            r"regexp_replace(lower(maker || ' ' || name), '[^\w+]|_', '', 'g')",
            persisted=True,
        )
    )

    voters: Mapped[list["RequestVote"]] = relationship(
        back_populates="request", cascade="all, delete-orphan", passive_deletes=True
    )

    __table_args__ = (
        CheckConstraint(
            "(status = 'duplicate') = (merged_into IS NOT NULL)",
            name="duplicate_is_merged",
        ),
        CheckConstraint("merged_into <> id", name="not_merged_into_itself"),
        CheckConstraint(
            "(status = 'fulfilled') = (item_id IS NOT NULL)", name="fulfilled_by_item"
        ),
        CheckConstraint(
            "(status = 'declined') = (reason IS NOT NULL)", name="declined_has_reason"
        ),
        Index(
            "uq_requests_match_key_active",
            "match_key",
            unique=True,
            postgresql_where=text("status IN ('open', 'accepted')"),
        ),
    )


class RequestVote(Base):
    """One upvote. The primary key stops a user from voting twice."""

    __tablename__ = "request_votes"

    request_id: Mapped[int] = mapped_column(
        ForeignKey("requests.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[str] = mapped_column(primary_key=True)
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    # When this person was told that the manual is published; see notices.py.
    notified_at: Mapped[datetime | None]
    notify_attempts: Mapped[int] = mapped_column(server_default="0")
    notify_after: Mapped[datetime | None]

    request: Mapped[Request] = relationship(back_populates="voters")


# Counted from request_votes on load, so it cannot drift from the real votes.
Request.votes = column_property(
    select(func.count())
    .select_from(RequestVote)
    .where(RequestVote.request_id == Request.id)
    .correlate_except(RequestVote)
    .scalar_subquery()
)
