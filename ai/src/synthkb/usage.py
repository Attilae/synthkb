"""What the models cost and how much the site is used, for admins.

Only totals: a question is for its asker alone, so neither its text nor who asked it
leaves here. Days are in UTC, and the last one is not over yet.
"""

from datetime import UTC, date, datetime, time, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy import ColumnElement, Date, case, cast, func, or_, select
from sqlalchemy.orm import Session

from synthkb.auth import CurrentAdmin
from synthkb.database import get_session
from synthkb.models import (
    Answer,
    AnswerStatus,
    Expense,
    ExpenseKind,
    Request,
    Submission,
)
from synthkb.spending import daily_limit, spent, visitor_limit, web_limit

# An answer still pending after this was interrupted and will never finish.
UNFINISHED = timedelta(minutes=10)

router = APIRouter()


class Limit(BaseModel):
    """In US dollars, over the last 24 hours."""

    spent: float
    limit: float


class Day(BaseModel):
    date: date
    costs: dict[ExpenseKind, float]
    answered: int = 0
    not_found: int = 0
    failed: int = 0


class KindUsage(BaseModel):
    kind: ExpenseKind
    calls: int
    cost: float


class ModelUsage(BaseModel):
    """Questions that a model finished, with or without finding an answer."""

    model: str
    questions: int
    cost: float
    median_ms: float | None


class Askers(BaseModel):
    people: int
    questions: int


class Usage(BaseModel):
    everyone: Limit
    visitors_limit: Limit
    web_limit: Limit
    # Oldest first, days without any use included.
    days: list[Day]
    kinds: list[KindUsage]
    models: list[ModelUsage]
    accounts: Askers
    visitors: Askers
    helpful: int
    not_helpful: int
    uploads: int
    requests: int


def utc_day(column) -> ColumnElement[date]:
    return cast(func.timezone("UTC", column), Date)


@router.get("/usage")
def view_usage(
    admin: CurrentAdmin,
    session: Annotated[Session, Depends(get_session)],
    days: Annotated[Literal["7", "30", "90"], Query()] = "30",
) -> Usage:
    today = datetime.now(UTC).date()
    first = today - timedelta(days=int(days) - 1)
    start = datetime.combine(first, time(), UTC)
    by_day = {
        day: Day(date=day, costs=dict.fromkeys(ExpenseKind, 0.0))
        for day in (first + timedelta(days=n) for n in range(int(days)))
    }

    kinds = {kind: KindUsage(kind=kind, calls=0, cost=0) for kind in ExpenseKind}
    day = utc_day(Expense.created_at)
    for on, kind, calls, cost in session.execute(
        select(day, Expense.kind, func.count(), func.sum(Expense.cost))
        .where(Expense.created_at >= start)
        .group_by(day, Expense.kind)
    ):
        kinds[kind].calls += calls
        kinds[kind].cost += cost
        # Midnight can pass between reading the clock and the table.
        if on in by_day:
            by_day[on].costs[kind] = cost

    finished = (
        Answer.created_at >= start,
        or_(
            Answer.status != AnswerStatus.PENDING,
            Answer.created_at < func.now() - UNFINISHED,
        ),
    )
    outcome = case(
        (Answer.status == AnswerStatus.ANSWERED, "answered"),
        (Answer.status == AnswerStatus.NOT_FOUND, "not_found"),
        else_="failed",
    ).label("outcome")
    counted = (
        select(utc_day(Answer.created_at).label("day"), outcome)
        .where(*finished)
        .subquery()
    )
    for on, name, count in session.execute(
        select(counted.c.day, counted.c.outcome, func.count()).group_by(
            counted.c.day, counted.c.outcome
        )
    ):
        if on in by_day:
            setattr(by_day[on], name, count)

    # Accounts never have this prefix; see Visitor in auth.py.
    visitor = Answer.user_id.startswith("visitor:")

    def askers(who: ColumnElement[bool]) -> Askers:
        people, questions = session.execute(
            select(func.count(Answer.user_id.distinct()), func.count()).where(
                *finished, who
            )
        ).one()
        return Askers(people=people, questions=questions)

    helpful, not_helpful = session.execute(
        select(
            func.count().filter(Answer.helpful.is_(True)),
            func.count().filter(Answer.helpful.is_(False)),
        ).where(*finished)
    ).one()
    models = session.execute(
        select(
            Answer.model,
            func.count().label("questions"),
            func.coalesce(func.sum(Answer.cost), 0).label("cost"),
            func.percentile_cont(0.5)
            .within_group(Answer.latency_ms)
            .label("median_ms"),
        )
        .where(*finished, Answer.model.is_not(None))
        .group_by(Answer.model)
        .order_by(func.count().desc(), Answer.model)
    )

    def added(table: type[Submission] | type[Request]) -> int:
        return session.scalar(
            select(func.count()).select_from(table).where(table.created_at >= start)
        )

    return Usage(
        everyone=Limit(spent=spent(session), limit=daily_limit()),
        visitors_limit=Limit(
            spent=spent(session, ExpenseKind.VISITOR_ANSWER), limit=visitor_limit()
        ),
        web_limit=Limit(
            spent=spent(session, ExpenseKind.WEB_RESEARCH), limit=web_limit()
        ),
        days=list(by_day.values()),
        kinds=list(kinds.values()),
        models=[ModelUsage.model_validate(row._asdict()) for row in models],
        accounts=askers(~visitor),
        visitors=askers(visitor),
        helpful=helpful,
        not_helpful=not_helpful,
        uploads=added(Submission),
        requests=added(Request),
    )
