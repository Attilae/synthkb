import asyncio
import logging
import os
import signal
import time
from collections.abc import Callable
from functools import partial
from pathlib import Path
from typing import Annotated, Any

import typer
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from synthkb import tracing
from synthkb.answers import forget_addresses
from synthkb.assistants import forget_calls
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
def research(
    question: Annotated[str, typer.Argument(help="In quotes.")],
) -> None:
    """Answer a question in several steps, and ask you before using unchecked specs.

    Searches the web if the manuals do not answer it.
    """
    # Slow to import, and most commands do not need it.
    from langgraph.checkpoint.memory import InMemorySaver
    from langgraph.types import Command

    from synthkb.research import create_agent, first_state, research_model_from_env
    from synthkb.web_research import web_from_env

    logging.basicConfig(level=logging.WARNING, format="%(levelname)s %(message)s")
    agent = create_agent(
        get_engine(),
        embedders_from_env(),
        research_model_from_env(),
        InMemorySaver(),
        web_from_env(),
    )
    config = {"configurable": {"thread_id": "cli"}}
    step: Any = first_state(question)
    while True:
        for update in agent.stream(step, config, stream_mode="updates"):
            for call in (update.get("agent") or {}).get("messages", []):
                for tool in call.tool_calls:
                    typer.secho(f"  {tool['name']} {tool['args']}", dim=True)
            for task in (update.get("search") or {}).get("searched", []):
                typer.secho(f"  search the web: {task}", dim=True)
        state = agent.get_state(config)
        if not state.interrupts:
            break
        step = Command(resume=[ask_about(row) for row in state.interrupts[0].value])
    show_result(state.values)


def ask_about(proposal: dict[str, Any]) -> dict[str, Any]:
    unit = "HP" if proposal["field"] == "hp" else "mA"
    typer.echo(
        f"\nNo admin has checked this yet. {proposal['item']}, {proposal['field']}:"
        f" {proposal['value']:g} {unit}\n  page {proposal['page']}: {proposal['quote']}"
    )
    return {"use": typer.confirm("Use it for this question?")}


def show_result(state: dict[str, Any]) -> None:
    result, report = state["result"], state["report"]
    typer.secho(f"\n{result['title'] or result['status']}", bold=True)
    if report:
        checks = [("Width, HP", report["width_hp"])]
        checks += [(f"{row['rail']}, mA", row) for row in report["power_ma"]]
        for name, row in checks:
            if row["status"] == "not_checked":
                continue
            missing = ", ".join(row["not_stated"])
            typer.echo(
                f"  {name}: {row['used']:g} of {row['available']:g},"
                f" {row['status']}"
                + (f" (not stated: {missing})" if missing else "")
            )
    for point in result["points"]:
        typer.echo(f"- {point['text']}")
        for quote in point["citations"]:
            typer.echo(f"  page {quote['page']}: {quote['quote']}")
    if web_points := result.get("web_points"):
        typer.echo("From the web. The manuals do not say it, and nobody checked this.")
        for point in web_points:
            typer.echo(f"- {point['text']}")
            for quote in point["citations"]:
                typer.echo(f"  {quote['url']}: {quote['quote']}")
    typer.secho(f"{state['steps']} steps, ${state['cost']:.5f}", dim=True)


@app.command()
def reembed() -> None:
    """Replace the vectors of every published manual. Costs money.

    Needed once after a change to what is embedded. Search keeps working meanwhile,
    and running it again is safe.
    """
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    for _ in fill_embeddings(get_engine(), embedders_from_env(), again=True):
        pass


@app.command()
def worker(
    once: Annotated[
        bool, typer.Option("--once", help="Stop when no job is due.")
    ] = False,
) -> None:
    """Publish approved documents, email voters, and extract specs.

    Also erases the hashed addresses of visitors and the calls of assistants after a
    day, and the saved steps of research that nobody went on with for a week.
    """
    from synthkb.research_runs import forget_runs  # slow to import

    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    tracing.start_from_env("worker")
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
        forget_calls(engine)
        forget_runs(engine)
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
                forget_calls(engine)
                forget_runs(engine)
                filling = fill_embeddings(engine, embedders)
                next_fill = time.monotonic() + FILL_SECONDS
            time.sleep(POLL_SECONDS)
