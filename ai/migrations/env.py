from logging.config import fileConfig

from alembic import context
from langgraph.checkpoint.postgres import PostgresSaver
from sqlalchemy import create_engine, pool

from synthkb.database import database_url
from synthkb.models import Base

if context.config.config_file_name is not None:
    fileConfig(context.config.config_file_name, disable_existing_loggers=False)


def include_object(obj, name, type_, reflected, compare_to) -> bool:
    # Better Auth keeps its tables in this database. Without this, autogenerate
    # would drop them. It also means dropping one of our tables is done by hand.
    return not (type_ == "table" and reflected and compare_to is None)


options = {"target_metadata": Base.metadata, "include_object": include_object}

if context.is_offline_mode():
    context.configure(url=database_url(), literal_binds=True, **options)
    with context.begin_transaction():
        context.run_migrations()
else:
    engine = create_engine(database_url(), poolclass=pool.NullPool)
    with engine.connect() as connection:
        context.configure(connection=connection, **options)
        with context.begin_transaction():
            context.run_migrations()
    # The research agent saves its state in tables of LangGraph, which has migrations of
    # its own. Here, so that every place that upgrades the database has them.
    url = engine.url.set(drivername="postgresql").render_as_string(hide_password=False)
    with PostgresSaver.from_conn_string(url) as saver:
        saver.setup()
