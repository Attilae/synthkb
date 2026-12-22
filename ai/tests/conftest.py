import os
import uuid
from collections.abc import Iterator
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from synthkb.models import Base

TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL")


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


@pytest.fixture
def engine(migrated: tuple[Engine, Config]) -> Iterator[Engine]:
    """For code that commits. Empties the tables afterwards."""
    yield migrated[0]
    tables = ", ".join(Base.metadata.tables)
    with migrated[0].begin() as connection:
        connection.execute(text(f"TRUNCATE {tables}"))
