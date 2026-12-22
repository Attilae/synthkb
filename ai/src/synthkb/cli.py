import logging
import time
from pathlib import Path
from typing import Annotated

import typer

from synthkb.database import get_engine
from synthkb.embed import embedders_from_env
from synthkb.inspect import inspect_pdf
from synthkb.jobs import fill_embeddings, run_next_job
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


@app.command()
def worker(
    once: Annotated[
        bool, typer.Option("--once", help="Stop when no job is due.")
    ] = False,
) -> None:
    """Parse, chunk, embed and publish approved documents."""
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    engine, storage, embedders = get_engine(), storage_from_env(), embedders_from_env()
    filling = fill_embeddings(engine, embedders)
    next_fill = time.monotonic() + FILL_SECONDS
    while True:
        if run_next_job(engine, storage, embedders):
            continue
        if next(filling, False):
            continue
        if once:
            return
        if time.monotonic() >= next_fill:
            filling = fill_embeddings(engine, embedders)
            next_fill = time.monotonic() + FILL_SECONDS
        time.sleep(POLL_SECONDS)
