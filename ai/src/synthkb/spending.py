"""One daily limit on what the models may cost, shared by everyone.

The expected cost is saved before a call and corrected afterwards. So calls that
run at the same time cannot pass the limit together, and one that fails halfway
still counts. Embeddings are not included, except for searches of assistants: only an
admin's approval causes the others, and a whole manual costs less than a cent.

Visitors without an account share a smaller limit inside it, so that bots cannot use
up the answers of people who have one. Research on the web has one as well, because a
single run can cost as much as hundreds of answers.
"""

import os
from datetime import timedelta
from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from synthkb.auth import CurrentAdmin
from synthkb.database import get_session
from synthkb.models import Expense, ExpenseKind

DEFAULT_LIMIT_USD = 1.0
DEFAULT_VISITOR_LIMIT_USD = 0.25
DEFAULT_WEB_LIMIT_USD = 0.5
PERIOD = timedelta(days=1)
# On the high side, in US dollars. An answer usually costs 0.0003 and is written
# twice at most; a long manual is one large request. Details need a few pages.
EXPECTED = {
    ExpenseKind.ANSWER: 0.002,
    ExpenseKind.VISITOR_ANSWER: 0.002,
    ExpenseKind.SPECS: 0.05,
    ExpenseKind.DETAILS: 0.005,
    # One step of the agent, not a whole run.
    ExpenseKind.RESEARCH: 0.005,
    # One call: a search with its two paid queries, or a step that reads the pages.
    ExpenseKind.WEB_RESEARCH: 0.02,
    # Passages of up to 12 manuals, and written twice at most.
    ExpenseKind.PATCHES: 0.02,
    # The vector of one question of at most 500 characters.
    ExpenseKind.ASSISTANT_SEARCH: 0.00003,
}
# Voyage does not state a price per call: 100 passages are about 21,000 tokens.
RERANK_COST = 0.0005

router = APIRouter()


class LimitReached(Exception):
    """The next call could pass the daily limit."""


def daily_limit() -> float:
    return float(os.environ.get("DAILY_LIMIT_USD") or DEFAULT_LIMIT_USD)


def visitor_limit() -> float:
    return float(os.environ.get("VISITOR_LIMIT_USD") or DEFAULT_VISITOR_LIMIT_USD)


def web_limit() -> float:
    return float(os.environ.get("WEB_RESEARCH_LIMIT_USD") or DEFAULT_WEB_LIMIT_USD)


def spent(session: Session, kind: ExpenseKind | None = None) -> float:
    """Over the last 24 hours, on this kind or on everything."""
    query = select(func.coalesce(func.sum(Expense.cost), 0)).where(
        Expense.created_at > func.now() - PERIOD
    )
    return session.scalar(query if kind is None else query.where(Expense.kind == kind))


def can_spend(session: Session, kind: ExpenseKind, calls: int = 1) -> bool:
    cost = EXPECTED[kind] * calls
    own_limit = {
        ExpenseKind.VISITOR_ANSWER: visitor_limit,
        ExpenseKind.WEB_RESEARCH: web_limit,
    }.get(kind)
    if own_limit and spent(session, kind) + cost > own_limit():
        return False
    return spent(session) + cost <= daily_limit()


def reserve(session: Session, kind: ExpenseKind) -> Expense:
    """Added to the caller's transaction, which must commit before the call."""
    session.execute(select(func.pg_advisory_xact_lock(func.hashtext("spending"))))
    if not can_spend(session, kind):
        raise LimitReached
    expense = Expense(kind=kind, cost=EXPECTED[kind])
    session.add(expense)
    return expense


def settle(session: Session, expense_id: int, cost: float | None) -> None:
    """Without a known cost, the expected one stays."""
    if cost is not None:
        session.get_one(Expense, expense_id).cost = cost


class Spending(BaseModel):
    spent: float
    limit: float


@router.get("/spending")
def view_spending(
    admin: CurrentAdmin, session: Annotated[Session, Depends(get_session)]
) -> Spending:
    """In US dollars, over the last 24 hours."""
    return Spending(spent=spent(session), limit=daily_limit())
