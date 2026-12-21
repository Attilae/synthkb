import os
import uuid
from collections.abc import Iterator
from pathlib import Path
from typing import get_args

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import Engine, create_engine, func, inspect, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from synthkb import LOCAL_DATABASE_URL
from synthkb.database import database_url
from synthkb.models import (
    EMBEDDING_DIMENSIONS,
    Base,
    Chunk,
    Document,
    DocumentStatus,
    Item,
    ItemKind,
    Request,
    RequestStatus,
    RequestVote,
    Submission,
    SubmissionStatus,
)
from synthkb.specs import Cited, ItemSpecs

TABLES = {
    "items",
    "documents",
    "chunks",
    "submissions",
    "requests",
    "request_votes",
}
TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL")


def test_database_url_defaults_to_the_local_database(monkeypatch) -> None:
    monkeypatch.delenv("DATABASE_URL", raising=False)
    assert database_url() == LOCAL_DATABASE_URL.replace("://", "+psycopg://")


def test_database_url_reads_the_environment(monkeypatch) -> None:
    monkeypatch.setenv("DATABASE_URL", "postgres://u:p@db/x")
    assert database_url() == "postgresql+psycopg://u:p@db/x"


def test_models_define_the_core_tables() -> None:
    assert set(Base.metadata.tables) == TABLES


def test_item_kinds_match_the_extracted_specs() -> None:
    cited = get_args(ItemSpecs.model_fields["kind"].annotation)[0]
    allowed = get_args(cited.model_fields["value"].annotation)
    assert {kind.value for kind in ItemKind} == set(allowed)


@pytest.fixture(scope="module")
def migrated() -> Iterator[tuple[Engine, Config]]:
    """A temporary database, so an existing one is never touched."""
    if not TEST_DATABASE_URL:
        pytest.skip("TEST_DATABASE_URL is not set")
    server = make_url(TEST_DATABASE_URL).set(drivername="postgresql+psycopg")
    name = f"synthkb_test_{uuid.uuid4().hex}"
    admin = create_engine(server, isolation_level="AUTOCOMMIT")
    with admin.connect() as connection:
        connection.execute(text(f"CREATE DATABASE {name}"))
    url = server.set(database=name)
    engine = create_engine(url)
    config = Config(Path(__file__).resolve().parents[1] / "alembic.ini")
    try:
        with pytest.MonkeyPatch.context() as patch:
            patch.setenv("DATABASE_URL", url.render_as_string(hide_password=False))
            command.upgrade(config, "head")
            yield engine, config
    finally:
        engine.dispose()
        with admin.connect() as connection:
            connection.execute(text(f"DROP DATABASE {name} WITH (FORCE)"))
        admin.dispose()


@pytest.fixture
def session(migrated: tuple[Engine, Config]) -> Iterator[Session]:
    with Session(migrated[0]) as session:
        yield session  # closing rolls back


def make_document(**values) -> Document:
    return Document(**{"sha256": "a" * 64, "uploaded_by": "user_1", **values})


def make_item(**values) -> Item:
    return Item(
        **{"maker": "Make Noise", "name": "Maths", "kind": ItemKind.MODULE, **values}
    )


def make_request(**values) -> Request:
    return Request(
        **{
            "maker": "Moog",
            "name": "Grandmother",
            "requested_by": "user_1",
            **values,
        }
    )


def assert_rejected(session: Session, constraint: str, *rows: Base) -> None:
    session.add_all(rows)
    with pytest.raises(IntegrityError) as error:
        session.flush()
    assert error.value.orig.diag.constraint_name == constraint


def test_migrations_match_the_models(migrated) -> None:
    command.check(migrated[1])


def test_autogenerate_ignores_tables_owned_by_better_auth(migrated) -> None:
    engine, config = migrated
    with engine.begin() as connection:
        connection.execute(text('CREATE TABLE "user" (id text PRIMARY KEY)'))
    try:
        command.check(config)
    finally:
        with engine.begin() as connection:
            connection.execute(text('DROP TABLE "user"'))


def test_downgrade_removes_the_tables_and_upgrade_restores_them(migrated) -> None:
    engine, config = migrated
    command.downgrade(config, "base")
    assert not TABLES & set(inspect(engine).get_table_names())
    command.upgrade(config, "head")
    assert TABLES <= set(inspect(engine).get_table_names())


def test_a_published_manual_round_trips(session: Session) -> None:
    specs = ItemSpecs(hp=Cited(value=20, page=3))
    document = make_document(
        item=make_item(aliases=["MATHS"], specs=specs.model_dump(mode="json")),
        status=DocumentStatus.PUBLISHED,
        chunks=[
            Chunk(
                page=3,
                section="Power",
                text="Rising envelopes",
                embedding=[0.5] * EMBEDDING_DIMENSIONS,
            )
        ],
        submissions=[Submission(submitted_by="user_1")],
    )
    session.add(document)
    session.flush()
    session.expire_all()

    assert ItemSpecs.model_validate(document.item.specs) == specs
    assert document.item.aliases == ["MATHS"]
    assert document.submissions[0].status is SubmissionStatus.PENDING_REVIEW
    assert len(document.chunks[0].embedding) == EMBEDDING_DIMENSIONS
    for query in ("envelope", "power"):
        match = Chunk.search_vector.bool_op("@@")(
            func.plainto_tsquery("english", query)
        )
        assert session.scalar(select(Chunk).where(match)) is document.chunks[0]


def test_new_rows_wait_for_review(session: Session) -> None:
    document, request = make_document(), make_request()
    session.add_all([document, request])
    session.flush()
    assert document.status is DocumentStatus.PENDING_REVIEW
    assert (request.status, request.votes) == (RequestStatus.OPEN, 0)


def test_deleting_a_document_deletes_its_chunks(session: Session) -> None:
    document = make_document(chunks=[Chunk(page=1, text="x")])
    session.add(document)
    session.flush()
    session.delete(document)
    session.flush()
    assert session.scalar(select(func.count()).select_from(Chunk)) == 0


def test_items_are_unique_ignoring_case(session: Session) -> None:
    assert_rejected(
        session, "uq_items_maker_name", make_item(), make_item(name="MATHS")
    )


def test_verified_specs_must_exist(session: Session) -> None:
    assert_rejected(
        session,
        "ck_items_verified_specs_exist",
        make_item(specs=None, specs_verified_by="admin_1"),
    )


def test_a_published_document_needs_an_item(session: Session) -> None:
    assert_rejected(
        session,
        "ck_documents_published_has_item",
        make_document(status=DocumentStatus.PUBLISHED),
    )


def test_unknown_statuses_are_rejected_by_the_database(session: Session) -> None:
    session.add(make_document())
    session.flush()
    with pytest.raises(IntegrityError) as error:
        session.execute(text("UPDATE documents SET status = 'live'"))
    assert error.value.orig.diag.constraint_name == "ck_documents_status"


def test_an_active_file_cannot_be_uploaded_twice(session: Session) -> None:
    assert_rejected(
        session, "uq_documents_sha256_active", make_document(), make_document()
    )


def test_a_rejected_file_can_be_uploaded_again(session: Session) -> None:
    session.add_all([make_document(status=DocumentStatus.REJECTED), make_document()])
    session.flush()


@pytest.mark.parametrize(
    ("values", "constraint"),
    [
        ({"status": "approved"}, "ck_submissions_decision_has_reviewer"),
        (
            {"status": "rejected", "reviewed_by": "admin_1"},
            "ck_submissions_rejection_has_reason",
        ),
    ],
)
def test_review_decisions_are_complete(session, values, constraint) -> None:
    assert_rejected(
        session,
        constraint,
        make_document(submissions=[Submission(submitted_by="user_1", **values)]),
    )


def test_a_duplicate_request_names_its_target(session: Session) -> None:
    target = make_request()
    session.add(target)
    session.flush()
    session.add(
        make_request(
            maker="moog",
            name="Grand Mother",
            status=RequestStatus.DUPLICATE,
            merged_into=target.id,
        )
    )
    session.flush()
    assert_rejected(
        session,
        "ck_requests_duplicate_is_merged",
        make_request(name="x", status=RequestStatus.DUPLICATE),
    )


def test_votes_are_counted_per_request(session: Session) -> None:
    popular = make_request(
        voters=[RequestVote(user_id="user_1"), RequestVote(user_id="user_2")]
    )
    other = make_request(name="Matriarch", voters=[RequestVote(user_id="user_1")])
    session.add_all([popular, other, make_request(name="Subharmonicon")])
    session.flush()
    session.expire_all()
    ranked = session.scalars(select(Request).order_by(Request.votes.desc())).all()
    assert [request.votes for request in ranked] == [2, 1, 0]
    assert ranked[0] is popular


def test_a_user_votes_once_per_request(session: Session) -> None:
    request = make_request()
    session.add(request)
    session.flush()
    insert = text("INSERT INTO request_votes (request_id, user_id) VALUES (:id, 'u')")
    session.execute(insert, {"id": request.id})
    with pytest.raises(IntegrityError) as error:
        session.execute(insert, {"id": request.id})
    assert error.value.orig.diag.constraint_name == "pk_request_votes"


def test_deleting_a_request_deletes_its_votes(session: Session) -> None:
    request = make_request(voters=[RequestVote(user_id="user_1")])
    session.add(request)
    session.flush()
    session.delete(request)
    session.flush()
    assert session.scalar(select(func.count()).select_from(RequestVote)) == 0
