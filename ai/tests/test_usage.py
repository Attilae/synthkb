"""Totals of costs and use, which only admins may see."""

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from synthkb.api import create_app
from synthkb.database import get_session
from synthkb.models import Answer, AnswerStatus, Expense, ExpenseKind, Request
from tokens import SECRET, auth

NOW = datetime.now(UTC)
VISITOR = "visitor:00000001-0000-4000-8000-000000000000"


@pytest.fixture
def client(engine, monkeypatch):
    monkeypatch.setenv("AUTH_TOKEN_SECRET", SECRET)
    monkeypatch.setenv("DAILY_LIMIT_USD", "2")
    monkeypatch.setenv("VISITOR_LIMIT_USD", "0.5")
    app = create_app(lambda: None)

    def sessions():
        with Session(engine) as session:
            yield session

    app.dependency_overrides[get_session] = sessions
    return TestClient(app)


def usage(client, days=7):
    response = client.get(f"/usage?days={days}", headers=auth(role="admin"))
    assert response.status_code == 200
    return response.json()


def add(engine, *rows) -> None:
    with Session(engine) as session:
        session.add_all(rows)
        session.commit()


def answer(status, user="user_1", ago=timedelta(), **more) -> Answer:
    title = "Yes" if status is AnswerStatus.ANSWERED else None
    return Answer(
        user_id=user,
        question="Is my secret safe?",
        status=status,
        title=title,
        created_at=NOW - ago,
        **more,
    )


def test_only_admins_see_it_and_only_for_known_periods(client) -> None:
    assert client.get("/usage").status_code == 401
    assert client.get("/usage", headers=auth()).status_code == 403
    wrong = client.get("/usage?days=5000", headers=auth(role="admin"))
    assert wrong.status_code == 422


def test_every_day_is_listed_without_any_use(client) -> None:
    seen = usage(client, 30)
    days = [day["date"] for day in seen["days"]]
    assert len(days) == 30
    assert days == sorted(days)
    assert seen["days"][-1]["costs"] == dict.fromkeys(ExpenseKind, 0)
    assert seen["models"] == []
    assert seen["everyone"] == {"spent": 0, "limit": 2}


def test_costs_are_added_up_per_day_and_kind(client, engine) -> None:
    old, recent = NOW - timedelta(days=7), NOW - timedelta(days=2)
    rows = [
        (ExpenseKind.SPECS, 0.05, NOW),
        (ExpenseKind.ANSWER, 0.001, NOW),
        (ExpenseKind.ANSWER, 0.002, NOW),
        (ExpenseKind.VISITOR_ANSWER, 0.004, NOW),
        (ExpenseKind.ANSWER, 0.01, recent),
        (ExpenseKind.ANSWER, 9, old),
    ]
    add(engine, *(Expense(kind=k, cost=c, created_at=at) for k, c, at in rows))
    seen = usage(client)
    assert seen["days"][-1]["costs"] == pytest.approx(
        {
            "answer": 0.003,
            "visitor_answer": 0.004,
            "specs": 0.05,
            "details": 0,
            "research": 0,
            "patches": 0,
            "web_research": 0,
            "assistant_search": 0,
        }
    )
    assert seen["days"][-3]["date"] == recent.date().isoformat()
    assert seen["days"][-3]["costs"]["answer"] == 0.01
    kinds = {row["kind"]: row for row in seen["kinds"]}
    assert kinds["answer"]["calls"] == 3
    assert kinds["answer"]["cost"] == pytest.approx(0.013)
    assert kinds["details"] == {"kind": "details", "calls": 0, "cost": 0}
    assert seen["everyone"]["spent"] == pytest.approx(0.057)
    assert seen["visitors_limit"] == {"spent": pytest.approx(0.004), "limit": 0.5}
    assert seen["web_limit"] == {"spent": 0, "limit": 0.5}


def test_days_are_in_utc_whatever_the_server_uses(client, engine) -> None:
    yesterday = (NOW - timedelta(days=1)).date()
    late = datetime(yesterday.year, yesterday.month, yesterday.day, 23, 59, tzinfo=UTC)
    early = late.replace(hour=0, minute=1)
    add(
        engine,
        *(Expense(kind=ExpenseKind.SPECS, cost=1, created_at=t) for t in (late, early)),
    )
    assert usage(client)["days"][-2]["costs"]["specs"] == 2


def test_questions_are_counted_without_saying_who_asked_what(client, engine) -> None:
    ago = timedelta(days=1)
    run = {"model": "a/b", "cost": 0.001, "ago": ago}
    add(
        engine,
        answer(AnswerStatus.ANSWERED, latency_ms=1000, helpful=True, **run),
        answer(AnswerStatus.ANSWERED, VISITOR, latency_ms=2000, helpful=False, **run),
        answer(AnswerStatus.NOT_FOUND, latency_ms=6000, **run),
        answer(AnswerStatus.FAILED, ago=ago),
        answer(AnswerStatus.PENDING, ago=ago),  # interrupted
        answer(AnswerStatus.PENDING, "user_2"),  # being written right now
        answer(AnswerStatus.ANSWERED, "user_3", ago=timedelta(days=8)),
        Request(maker="Doepfer", name="A-110", requested_by="user_1"),
    )
    response = client.get("/usage?days=7", headers=auth(role="admin"))
    seen = response.json()
    day = seen["days"][-2]
    assert (day["answered"], day["not_found"], day["failed"]) == (2, 1, 2)
    assert seen["days"][-1]["failed"] == 0
    assert seen["accounts"] == {"people": 1, "questions": 4}
    assert seen["visitors"] == {"people": 1, "questions": 1}
    assert (seen["helpful"], seen["not_helpful"]) == (1, 1)
    assert seen["models"] == [
        {
            "model": "a/b",
            "questions": 3,
            "cost": pytest.approx(0.003),
            "median_ms": 2000,
        }
    ]
    assert (seen["uploads"], seen["requests"]) == (0, 1)
    for private in ("secret", "user_1", "visitor:"):
        assert private not in response.text
