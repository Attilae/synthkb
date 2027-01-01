"""Runs of the research agent for the web app: start, look, approve values, go on.

A run works in a thread of the API and saves every step in Postgres, through
LangGraph's checkpointer. So it can wait for a person for days, and go on after a
restart or an error where it stopped, without paying again for the steps before.

`research_runs` holds what the page shows. The saved steps, which contain text from
the manuals, are deleted as soon as a run has a result.
"""

import logging
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import datetime, timedelta
from functools import lru_cache
from typing import Annotated, Any

from fastapi import APIRouter, Depends
from langchain_core.messages import AIMessage
from langchain_openai import ChatOpenAI
from langgraph.checkpoint.postgres import PostgresSaver
from langgraph.types import Command
from pydantic import BaseModel, Field
from sqlalchemy import Engine, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from synthkb import tracing
from synthkb.answers import CitedManual, Point, QuestionText, lock
from synthkb.auth import CurrentUser
from synthkb.database import get_engine
from synthkb.documents import DatabaseSession, error
from synthkb.embed import Embedders, embedders_from_env
from synthkb.models import (
    Document,
    DocumentStatus,
    ExpenseKind,
    Item,
    ResearchRun,
    ResearchStatus,
)
from synthkb.rack import RackReport
from synthkb.research import (
    Decided,
    Decision,
    Proposal,
    create_agent,
    first_state,
    research_model_from_env,
)
from synthkb.spending import LimitReached, can_spend
from synthkb.web_research import Web, WebPoint, web_from_env

logger = logging.getLogger(__name__)

DAILY_RUNS = 10
# Times a run may go on after stopping by itself. A failed call can cost money.
MAX_CONTINUES = 3
# Longer than one step can take. After that, its process must have stopped.
STALE = timedelta(minutes=5)
KEEP = timedelta(days=7)
# At the same time, for everyone. Apart from the threads that answer requests.
WORKERS = 4
SHOWN_RUNS = 20

UNFINISHED = (ResearchStatus.RUNNING, ResearchStatus.WAITING, ResearchStatus.PAUSED)

router = APIRouter()


class Step(BaseModel):
    """One tool call or step on the web, for the list of what the agent did."""

    tool: str
    text: str | None = None
    item: str | None = None


class Superseded(Exception):
    """The run went on elsewhere, so this thread must stop."""


@contextmanager
def checkpointer(engine: Engine) -> Iterator[PostgresSaver]:
    url = engine.url.set(drivername="postgresql").render_as_string(hide_password=False)
    with PostgresSaver.from_conn_string(url) as saver:
        yield saver


def thread_of(run_id: int) -> dict[str, Any]:
    return {"configurable": {"thread_id": f"research:{run_id}"}}


# Working on a run


def save(engine: Engine, run_id: int, attempt: int, **values: Any) -> None:
    """Also shows that the run is alive. Raises Superseded if it is no longer ours."""
    with Session(engine) as session:
        found = session.execute(
            update(ResearchRun)
            .where(
                ResearchRun.id == run_id,
                ResearchRun.attempt == attempt,
                ResearchRun.status == ResearchStatus.RUNNING,
            )
            .values(touched_at=func.now(), **values)
        )
        if not found.rowcount:
            raise Superseded
        session.commit()


def steps_of(session: Session, reply: AIMessage) -> list[Step]:
    steps = []
    for call in reply.tool_calls:
        arguments = call["args"]
        item_id = arguments.get("item_id")
        # The model wrote these, so they can be anything.
        item = session.get(Item, item_id) if type(item_id) is int else None
        text = arguments.get("query") or arguments.get("question")
        steps.append(
            Step(
                tool=call["name"],
                text=text[:500] if isinstance(text, str) else None,
                item=f"{item.maker} {item.name}" if item else None,
            )
        )
    return steps


def web_steps(node: str, done: dict[str, Any]) -> list[Step]:
    if node == "search":
        return [Step(tool="search_web", text=text) for text in done["searched"]]
    if node == "plan" and done["tasks"]:
        return [Step(tool="plan_web")]
    # Without a cost, nothing was found that could be written about.
    if node == "synthesize" and "cost" in done:
        return [Step(tool="write_report" if done["draft"] else "no_report")]
    if node == "review":
        return [Step(tool="approve_report" if "result" in done else "refuse_report")]
    return []


def work(
    engine: Engine,
    embedders: Embedders,
    model: ChatOpenAI,
    web: Web,
    run_id: int,
    attempt: int,
    decisions: list[dict[str, Any]] | None = None,
) -> None:
    """Go on with a run until it has a result, waits for a person or stops."""
    try:
        with (
            tracing.step("research", "AGENT") as step,
            checkpointer(engine) as saver,
        ):
            step.note(run_id=run_id, attempt=attempt)
            proceed(engine, saver, embedders, model, web, run_id, attempt, decisions)
    except Superseded:
        logger.warning("research run %s went on elsewhere", run_id)
    except Exception as exc:
        # Every step before this one is saved, so the person can go on from there.
        if isinstance(exc, LimitReached):
            logger.warning("the daily spending limit is reached")
        else:
            logger.warning("research run %s stopped: %r", run_id, exc)
        try:
            save(engine, run_id, attempt, status=ResearchStatus.PAUSED)
        except Superseded:
            pass


def proceed(
    engine: Engine,
    saver: PostgresSaver,
    embedders: Embedders,
    model: ChatOpenAI,
    web: Web,
    run_id: int,
    attempt: int,
    decisions: list[dict[str, Any]] | None,
) -> None:
    agent = create_agent(engine, embedders, model, saver, web)
    thread = thread_of(run_id)
    save(engine, run_id, attempt)
    with Session(engine) as session:
        run = session.get_one(ResearchRun, run_id)
        question, log = run.question, list(run.log)

    before = agent.get_state(thread)
    step: Any = None  # go on where it stopped
    if not before.values:
        step = first_state(question)
    elif before.interrupts:
        step = Command(resume=decisions) if decisions is not None else None
    # Without an answer, a run that waits for one can only show its question again.
    if step is not None or not before.interrupts:
        cost = before.values.get("cost", 0.0)
        # sync: a step is saved before the next one costs anything.
        for update_ in agent.stream(
            step, thread, stream_mode="updates", durability="sync"
        ):
            values: dict[str, Any] = {}
            for node, done in update_.items():
                if not isinstance(done, dict):
                    continue  # an interrupt
                if node == "agent":
                    with Session(engine) as session:
                        for reply in done["messages"]:
                            log += [row.model_dump() for row in steps_of(session, reply)]
                    values["model"] = done["model"]
                else:
                    log += [row.model_dump() for row in web_steps(node, done)]
                cost += done.get("cost", 0.0)
            save(engine, run_id, attempt, log=log, cost=cost, **values)

    after = agent.get_state(thread)
    state = after.values
    if after.interrupts:
        save(
            engine,
            run_id,
            attempt,
            status=ResearchStatus.WAITING,
            pending=after.interrupts[0].value,
            decided=state["decided"],
        )
        return
    result = state["result"]
    save(
        engine,
        run_id,
        attempt,
        status=ResearchStatus(result["status"]),
        title=result["title"],
        points=result["points"],
        web_points=result.get("web_points", []),
        report=state["report"],
        pending=[],
        decided=state["decided"],
        # Also here, in case it stopped between a step and saving it.
        cost=state["cost"],
    )
    saver.delete_thread(thread["configurable"]["thread_id"])


def forget_runs(engine: Engine) -> None:
    """Give up runs nobody went on with, and delete their saved steps."""
    with Session(engine) as session:
        expired = session.scalars(
            update(ResearchRun)
            .where(
                ResearchRun.status.in_(UNFINISHED),
                ResearchRun.touched_at < func.now() - KEEP,
            )
            .values(status=ResearchStatus.EXPIRED, pending=[])
            .returning(ResearchRun.id)
        ).all()
        session.commit()
    if expired:
        with checkpointer(engine) as saver:
            for run_id in expired:
                saver.delete_thread(thread_of(run_id)["configurable"]["thread_id"])


# Routes


@lru_cache
def pool() -> ThreadPoolExecutor:
    return ThreadPoolExecutor(WORKERS, thread_name_prefix="research")


@lru_cache
def model_from_env() -> ChatOpenAI:
    return research_model_from_env()


Start = Callable[..., Any]


def starter() -> Start:
    """Runs a function in the background. The tests call it at once instead."""
    return pool().submit


class Background:
    def __init__(
        self,
        start: Annotated[Start, Depends(starter)],
        engine: Annotated[Engine, Depends(get_engine)],
        embedders: Annotated[Embedders, Depends(embedders_from_env)],
        model: Annotated[ChatOpenAI, Depends(model_from_env)],
        web: Annotated[Web, Depends(web_from_env)],
    ) -> None:
        self._start = start
        self._parts = (engine, embedders, model, web)

    def __call__(self, run: ResearchRun, decisions: list[dict] | None = None) -> None:
        self._start(work, *self._parts, run.id, run.attempt, decisions)


class ResearchQuestion(BaseModel):
    question: QuestionText


class RunCreated(BaseModel):
    id: int


class RunSummary(BaseModel):
    id: int
    question: str
    created_at: datetime
    status: str
    title: str | None


class RunPage(RunSummary):
    log: list[Step]
    pending: list[Proposal]
    decided: list[Decided]
    points: list[Point]
    # Instead of points, when the manuals did not say it and the web did.
    web_points: list[WebPoint]
    report: RackReport | None
    # The published manuals that anything above cites.
    documents: list[CitedManual]
    can_continue: bool


class Approval(Decision):
    call_id: str = Field(max_length=200)


class Approvals(BaseModel):
    decisions: list[Approval] = Field(min_length=1, max_length=100)


def is_stale(session: Session, run: ResearchRun) -> bool:
    """Its process stopped without a word, for example in a deployment."""
    return run.status is ResearchStatus.RUNNING and session.scalar(
        select(func.now() - run.touched_at > STALE)
    )


def shown_status(session: Session, run: ResearchRun) -> str:
    return "paused" if is_stale(session, run) else run.status.value


def own_run(session: Session, run_id: int, user_id: str, **options: Any) -> ResearchRun:
    run = session.get(ResearchRun, run_id, **options)
    if run is None or run.user_id != user_id:
        raise error(404, "run_not_found")
    return run


def pause_stale(session: Session, user_id: str) -> None:
    """One whose process died would block the others of this person for good."""
    session.execute(
        update(ResearchRun)
        .where(
            ResearchRun.user_id == user_id,
            ResearchRun.status == ResearchStatus.RUNNING,
            ResearchRun.touched_at < func.now() - STALE,
        )
        .values(status=ResearchStatus.PAUSED)
    )


def go_on(session: Session, run: ResearchRun) -> None:
    """Makes the caller the only one who may work on the run. Commits."""
    if not can_spend(session, ExpenseKind.RESEARCH):
        raise error(503, "spending_limit")
    pause_stale(session, run.user_id)
    session.execute(
        update(ResearchRun)
        .where(ResearchRun.id == run.id)
        .values(attempt=run.attempt + 1, touched_at=func.now())
    )
    run.status = ResearchStatus.RUNNING
    try:
        session.commit()
    except IntegrityError:
        raise error(409, "already_running") from None


@router.post("/research", status_code=201)
def start_run(
    body: ResearchQuestion,
    user: CurrentUser,
    session: DatabaseSession,
    background: Annotated[Background, Depends()],
) -> RunCreated:
    lock(session, f"research {user.id}")
    today = select(func.count()).where(
        ResearchRun.user_id == user.id,
        ResearchRun.created_at > func.now() - timedelta(days=1),
    )
    if session.scalar(today) >= DAILY_RUNS:
        raise error(429, "daily_limit", limit=DAILY_RUNS)
    if not can_spend(session, ExpenseKind.RESEARCH):
        raise error(503, "spending_limit")
    pause_stale(session, user.id)
    run = ResearchRun(user_id=user.id, question=body.question)
    session.add(run)
    try:
        session.commit()
    except IntegrityError:
        raise error(409, "already_running") from None
    background(run)
    return RunCreated(id=run.id)


@router.get("/research")
def list_runs(user: CurrentUser, session: DatabaseSession) -> list[RunSummary]:
    runs = session.scalars(
        select(ResearchRun)
        .where(ResearchRun.user_id == user.id)
        .order_by(ResearchRun.id.desc())
        .limit(SHOWN_RUNS)
    )
    return [summary(session, run) for run in runs]


def summary(session: Session, run: ResearchRun) -> RunSummary:
    return RunSummary(
        id=run.id,
        question=run.question,
        created_at=run.created_at,
        status=shown_status(session, run),
        title=run.title,
    )


@router.get("/research/{run_id}")
def view_run(run_id: int, user: CurrentUser, session: DatabaseSession) -> RunPage:
    run = own_run(session, run_id, user.id)
    points = [Point.model_validate(point) for point in run.points]
    report = run.report and RackReport.model_validate(run.report)
    cited = {row["document_id"] for row in [*run.pending, *run.decided]}
    cited |= {row.document_id for point in points for row in point.citations}
    if report:
        cited |= {row.document_id for row in report.modules} - {None}
    documents = session.scalars(
        select(Document)
        .where(Document.id.in_(cited), Document.status == DocumentStatus.PUBLISHED)
        .order_by(Document.id)
    ).all()
    page = RunPage(
        **summary(session, run).model_dump(),
        log=run.log,
        pending=run.pending,
        decided=run.decided,
        points=points,
        web_points=run.web_points,
        report=report,
        documents=[CitedManual.model_validate(document) for document in documents],
        can_continue=run.continued < MAX_CONTINUES,
    )
    if len(documents) < len(cited):
        # Like an answer that quotes a withdrawn manual.
        return page.model_copy(
            update={"status": "withdrawn", "title": None, "report": None}
            | dict.fromkeys(["pending", "decided", "points", "documents"], [])
        )
    return page


@router.post("/research/{run_id}/decisions", status_code=204)
def decide(
    run_id: int,
    body: Approvals,
    user: CurrentUser,
    session: DatabaseSession,
    background: Annotated[Background, Depends()],
) -> None:
    run = own_run(session, run_id, user.id, with_for_update=True)
    if run.status is not ResearchStatus.WAITING:
        raise error(409, "not_waiting")
    given = {row.call_id: row for row in body.decisions}
    # An old tab may still show other values.
    if given.keys() != {row["call_id"] for row in run.pending}:
        raise error(409, "not_waiting")
    decisions = []
    for proposal in run.pending:
        decision = given[proposal["call_id"]]
        if (
            proposal["field"] == "hp"
            and decision.value is not None
            and decision.value != int(decision.value)
        ):
            raise error(422, "whole_number")
        decisions.append(Decision(use=decision.use, value=decision.value).model_dump())
    go_on(session, run)
    background(run, decisions)


@router.post("/research/{run_id}/continue", status_code=204)
def continue_run(
    run_id: int,
    user: CurrentUser,
    session: DatabaseSession,
    background: Annotated[Background, Depends()],
) -> None:
    run = own_run(session, run_id, user.id, with_for_update=True)
    if run.status is not ResearchStatus.PAUSED and not is_stale(session, run):
        raise error(409, "not_paused")
    if run.continued >= MAX_CONTINUES:
        raise error(409, "too_many_tries")
    run.continued += 1
    go_on(session, run)
    background(run)
