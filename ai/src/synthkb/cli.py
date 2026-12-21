from pathlib import Path
from typing import Annotated

import typer

from synthkb.inspect import inspect_pdf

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
