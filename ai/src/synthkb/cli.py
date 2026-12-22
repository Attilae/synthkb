import logging
import time
from pathlib import Path
from typing import Annotated

import typer

from synthkb.database import get_engine
from synthkb.embed import voyage_from_env
from synthkb.inspect import inspect_pdf
from synthkb.jobs import run_next_job
from synthkb.storage import storage_from_env

POLL_SECONDS = 2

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
    engine, storage, embedder = get_engine(), storage_from_env(), voyage_from_env()
    while True:
        if run_next_job(engine, storage, embedder):
            continue
        if once:
            return
        time.sleep(POLL_SECONDS)
