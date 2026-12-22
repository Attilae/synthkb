import os
from collections.abc import Iterator
from functools import lru_cache

from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import Session

from synthkb import LOCAL_DATABASE_URL


def database_url() -> str:
    """DATABASE_URL, or the local database, using the psycopg 3 driver."""
    url = os.environ.get("DATABASE_URL") or LOCAL_DATABASE_URL
    for prefix in ("postgresql://", "postgres://"):
        if url.startswith(prefix):
            return "postgresql+psycopg://" + url.removeprefix(prefix)
    return url


@lru_cache
def get_engine() -> Engine:
    return create_engine(database_url(), pool_pre_ping=True)


def get_session() -> Iterator[Session]:
    """Request-scoped session. Routes commit; anything else rolls back."""
    with Session(get_engine()) as session:
        yield session
