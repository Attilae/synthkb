import asyncio
import logging
import os
import signal
import time
from collections.abc import Callable
from functools import partial
from pathlib import Path
from typing import Annotated

import typer
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from synthkb.answers import forget_addresses
from synthkb.database import get_engine
from synthkb.embed import embedders_from_env
from synthkb.extract import ManualPage
from synthkb.inspect import inspect_pdf
from synthkb.jobs import SpecsReader, fill_embeddings, run_next_job
from synthkb.mail import mailer_from_env
from synthkb.mcp_server import create_server
from synthkb.models import ExpenseKind
from synthkb.notices import send_next_notice
from synthkb.openrouter import openrouter_from_env
from synthkb.specs import ItemSpecs
from synthkb.spending import reserve, settle
from synthkb.storage import storage_from_env

POLL_SECONDS = 2
# How often to look for chunks that an embedding provider missed.
FILL_SECONDS = 300

app = typer.Typer()


@app.callback()
def main() -> None:
    """Synth KB tools."""


@app.command()
def inspect(
    manual: Annotated[Path, typer.Argument(exists=True, dir_okay=False, readable=True)],
) -> None:
    """Print page count, text coverage, and pages that need OCR."""
    typer.echo(inspect_pdf(manual))


def specs_reader(runner: asyncio.Runner, engine: Engine) -> SpecsReader | None:
    """Every call shares the runner's event loop, as the HTTP client needs."""
    try:
        extractor = openrouter_from_env()
    except RuntimeError as exc:
        logging.warning("specs will not be extracted: %s", exc)
        return None

    def read(pages: list[ManualPage]) -> ItemSpecs:
        with Session(engine) as session:
            expense = reserve(session, ExpenseKind.SPECS)
            session.commit()
            expense_id = expense.id
        reply = runner.run(extractor.extract(pages))
        with Session(engine) as session:
            settle(session, expense_id, reply.cost)
            session.commit()
        return reply.output

    return read


def notice_sender(engine: Engine) -> Callable[[], bool]:
    """Without settings for email, voters are not told."""
    web_url = os.environ.get("WEB_URL")
    try:
        if not web_url:
            raise RuntimeError("WEB_URL is not set")
        mailer = mailer_from_env()
    except RuntimeError as exc:
        logging.warning("voters will not be emailed: %s", exc)
        return lambda: False
    return partial(send_next_notice, engine, mailer, web_url)


@app.command()
def mcp() -> None:
    """Serve read-only tools to an AI assistant over stdin and stdout."""
    # Stdout carries the protocol, so nothing else may print there. Logs go to stderr.
    logging.basicConfig(level=logging.WARNING, format="%(levelname)s %(message)s")
    try:
        embedders = embedders_from_env()
    except RuntimeError as exc:
        logging.warning("search will only match words: %s", exc)
        embedders = {}
    create_server(get_engine(), embedders).run()


@app.command()
def worker(
    once: Annotated[
        bool, typer.Option("--once", help="Stop when no job is due.")
    ] = False,
) -> None:
    """Publish approved documents, email voters, and extract specs.

    Also erases the hashed addresses of visitors after a day.
    """
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    stopping = False

    def stop(*_: object) -> None:
        nonlocal stopping
        stopping = True

    # A deploy sends SIGTERM. Finishing the current job first matters: a job that
    # is cut off waits for its lease to end and loses one of its attempts.
    signal.signal(signal.SIGTERM, stop)
    engine, storage, embedders = get_engine(), storage_from_env(), embedders_from_env()
    with asyncio.Runner() as runner:
        read_specs = specs_reader(runner, engine)
        send_notice = notice_sender(engine)
        forget_addresses(engine)
        filling = fill_embeddings(engine, embedders)
        next_fill = time.monotonic() + FILL_SECONDS
        while not stopping:
            if run_next_job(engine, storage, embedders, read_specs):
                continue
            if send_notice():
                continue
            if next(filling, False):
                continue
            if once:
                return
            if time.monotonic() >= next_fill:
                forget_addresses(engine)
                filling = fill_embeddings(engine, embedders)
                next_fill = time.monotonic() + FILL_SECONDS
            time.sleep(POLL_SECONDS)
