import os

from synthkb import LOCAL_DATABASE_URL


def database_url() -> str:
    """DATABASE_URL, or the local database, using the psycopg 3 driver."""
    url = os.environ.get("DATABASE_URL") or LOCAL_DATABASE_URL
    for prefix in ("postgresql://", "postgres://"):
        if url.startswith(prefix):
            return "postgresql+psycopg://" + url.removeprefix(prefix)
    return url
