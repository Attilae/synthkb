from pathlib import Path

from synthkb import LOCAL_DATABASE_URL

ROOT = Path(__file__).resolve().parents[2]


def test_compose_enables_pgvector_for_the_local_database() -> None:
    compose = (ROOT / "compose.yml").read_text()
    init_sql = (ROOT / "docker" / "postgres" / "init.sql").read_text()

    assert "pgvector/pgvector:pg17" in compose
    assert "POSTGRES_USER: synthkb" in compose
    assert "POSTGRES_PASSWORD: synthkb" in compose
    assert "POSTGRES_DB: synthkb" in compose
    assert "CREATE EXTENSION IF NOT EXISTS vector;" in init_sql
    assert LOCAL_DATABASE_URL == "postgresql://synthkb:synthkb@localhost:5432/synthkb"
