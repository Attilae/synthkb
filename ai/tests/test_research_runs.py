"""Research runs behind the API, with the state saved in Postgres between requests."""

import time

import httpx
import jwt
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select, text, update
from sqlalchemy.orm import Session

from synthkb import research_runs
from synthkb.api import create_app
from synthkb.database import get_engine, get_session
from synthkb.embed import embedders_from_env
from synthkb.models import Document, Expense, ResearchRun
from synthkb.research import research_model
from synthkb.research_runs import DAILY_RUNS, MAX_CONTINUES, forget_runs, work
from synthkb.web_research import Web, web_from_env
from test_research import QUESTION, Script, finish, items, propose, rack, search

__all__ = ["items"]  # a fixture

SECRET = "test-secret-with-at-least-32-characters"
OLD = text("now() - interval '6 minutes'")


class App:
    """The API with a scripted model. Runs work at once, or when told to."""

    def __init__(self, engine, script) -> None:
        self.engine = engine
        client = httpx.Client(transport=httpx.MockTransport(self._answer))
        self.script = script
        self.model = research_model(client, "key", ["first"])
        self.web: Web | None = None
        self.held: list | None = None
        app = create_app(lambda: None)

        def session():
            with Session(engine) as session:
                yield session

        app.dependency_overrides |= {
            get_session: session,
            get_engine: lambda: engine,
            embedders_from_env: lambda: {},
            research_runs.model_from_env: lambda: self.model,
            web_from_env: lambda: self.web,
            research_runs.starter: lambda: self._start,
        }
        self.http = TestClient(app)

    def _answer(self, request: httpx.Request) -> httpx.Response:
        return self.script(request)

    def _start(self, function, *arguments) -> None:
        if self.held is None:
            function(*arguments)
        else:
            self.held.append((function, arguments))

    def call(self, method, path="", user="user_1", role="user", **options):
        claims = {"sub": user, "role": role, "aud": "synthkb-ai"}
        claims |= {"exp": time.time() + 60}
        token = jwt.encode(claims, SECRET, algorithm="HS256")
        headers = {"Authorization": f"Bearer {token}"}
        return self.http.request(method, f"/research{path}", headers=headers, **options)

    def ask(self, question=QUESTION, **options) -> int:
        response = self.call("POST", json={"question": question}, **options)
        assert response.status_code == 201, response.text
        return response.json()["id"]

    def view(self, run_id, **options) -> dict:
        return self.call("GET", f"/{run_id}", **options).json()

    def decide(self, run_id, *decisions, **options):
        body = {"decisions": list(decisions)}
        return self.call("POST", f"/{run_id}/decisions", json=body, **options)

    def set(self, run_id, **values) -> None:
        with Session(self.engine) as session:
            session.execute(
                update(ResearchRun).where(ResearchRun.id == run_id).values(**values)
            )
            session.commit()

    def saved_steps(self) -> int:
        with self.engine.connect() as connection:
            return connection.scalar(text("SELECT count(*) FROM checkpoints"))


@pytest.fixture
def app(engine, monkeypatch) -> App:
    monkeypatch.setenv("AUTH_TOKEN_SECRET", SECRET)
    with engine.begin() as connection:
        connection.execute(
            text("TRUNCATE checkpoints, checkpoint_blobs, checkpoint_writes")
        )
    return App(engine, Script([finish("absent")]))


def until_approval(items) -> list:
    rings = items["Rings"]
    return [[rack(items)], [search(rings)], [propose(rings)]]


def error_of(response) -> tuple[int, str]:
    return response.status_code, response.json()["detail"]["error"]


def test_a_run_waits_for_approval_and_then_finishes(app, items) -> None:
    app.script = Script(*until_approval(items), [rack(items)], [finish()])
    run_id = app.ask()
    page = app.view(run_id)
    assert (page["status"], page["title"]) == ("waiting", None)
    [proposal] = page["pending"]
    assert (proposal["item"], proposal["value"]) == ("Maker Rings", 14)
    assert [row["id"] for row in page["documents"]] == [proposal["document_id"]]
    assert page["log"] == [
        {"tool": "check_rack", "text": None, "item": None},
        {"tool": "search_manuals", "text": "How wide is it?", "item": "Maker Rings"},
        {"tool": "propose_spec", "text": None, "item": "Maker Rings"},
    ]
    assert app.saved_steps() > 0

    # Every request builds a new agent, so all of this came from the database.
    approval = {"call_id": proposal["call_id"], "use": True}
    assert app.decide(run_id, approval).status_code == 204
    page = app.view(run_id)
    assert (page["status"], page["title"]) == ("answered", "It fits: width")
    assert page["report"]["width_hp"]["used"] == 34
    assert (page["pending"], len(page["decided"])) == ([], 1)
    assert len(page["documents"]) == 2
    assert app.saved_steps() == 0
    with Session(app.engine) as session:
        assert session.scalar(select(func.sum(Expense.cost))) == pytest.approx(0.0005)
        assert session.get_one(ResearchRun, run_id).cost == pytest.approx(0.0005)
    assert error_of(app.decide(run_id, approval)) == (409, "not_waiting")


def test_a_person_can_correct_or_refuse_a_value(app, items) -> None:
    app.script = Script(*until_approval(items), [rack(items)], [finish()])
    run_id = app.ask()
    [proposal] = app.view(run_id)["pending"]
    call_id = proposal["call_id"]
    half = {"call_id": call_id, "use": True, "value": 14.5}
    assert error_of(app.decide(run_id, half)) == (422, "whole_number")
    other = {"call_id": "call_of_an_old_tab", "use": True}
    assert error_of(app.decide(run_id, other)) == (409, "not_waiting")
    assert app.decide(run_id, half | {"value": 16}).status_code == 204
    page = app.view(run_id)
    assert page["report"]["width_hp"]["used"] == 36
    assert page["decided"][0]["corrected"] is True

    app.script = Script(*until_approval(items), [rack(items)], [finish()], [finish()])
    run_id = app.ask()
    [proposal] = app.view(run_id)["pending"]
    app.decide(run_id, {"call_id": proposal["call_id"], "use": False})
    assert app.view(run_id)["title"] == "Not certain: width"


def test_after_an_error_it_goes_on_without_paying_again(app, items) -> None:
    working = Script([rack(items)], [finish()], [finish()])

    def failing(request):
        if len(working.requests) == 1:
            return httpx.Response(500)
        return working(request)

    app.script = failing
    run_id = app.ask()
    page = app.view(run_id)
    assert (page["status"], page["can_continue"], len(page["log"])) == ("paused", True, 1)
    app.script = working
    assert app.call("POST", f"/{run_id}/continue").status_code == 204
    page = app.view(run_id)
    assert page["status"] == "answered"
    # The rack check from before the error was not asked for again.
    assert [row["tool"] for row in page["log"]].count("check_rack") == 1
    assert error_of(app.call("POST", f"/{run_id}/continue")) == (409, "not_paused")


def test_it_can_only_go_on_a_few_times(app) -> None:
    app.script = lambda request: httpx.Response(500)
    run_id = app.ask()
    for _ in range(MAX_CONTINUES):
        assert app.call("POST", f"/{run_id}/continue").status_code == 204
    assert app.view(run_id)["can_continue"] is False
    assert error_of(app.call("POST", f"/{run_id}/continue")) == (409, "too_many_tries")


def test_a_run_whose_process_died_can_go_on(app, items) -> None:
    app.script = Script(*until_approval(items), [rack(items)], [finish()])
    app.held = []
    run_id = app.ask()
    assert app.view(run_id)["status"] == "running"
    assert error_of(app.call("POST", f"/{run_id}/continue")) == (409, "not_paused")
    app.set(run_id, touched_at=OLD)
    assert app.view(run_id)["status"] == "paused"
    assert app.call("POST", f"/{run_id}/continue").status_code == 204
    (function, first), (_, second) = app.held
    # The first process was only slow. It must not work on the same run.
    function(*first)
    assert app.view(run_id)["log"] == []
    function(*second)
    assert app.view(run_id)["status"] == "waiting"

    # It died after the approval, before the agent knew about it: the person is asked again.
    app.held.clear()
    [proposal] = app.view(run_id)["pending"]
    approval = {"call_id": proposal["call_id"], "use": True}
    app.decide(run_id, approval)
    app.set(run_id, touched_at=OLD)
    app.held = None
    app.call("POST", f"/{run_id}/continue")
    assert app.view(run_id)["status"] == "waiting"
    app.decide(run_id, approval)
    assert app.view(run_id)["status"] == "answered"


def test_one_run_at_a_time_and_ten_a_day(app) -> None:
    app.held = []
    first = app.ask()
    again = app.call("POST", json={"question": QUESTION})
    assert error_of(again) == (409, "already_running")
    app.ask(user="user_2")
    # A dead one does not block the next, or going on with it.
    app.set(first, touched_at=OLD)
    second = app.ask()
    assert app.view(first)["status"] == "paused"
    assert error_of(app.call("POST", f"/{first}/continue")) == (409, "already_running")
    app.set(second, touched_at=OLD)
    assert app.call("POST", f"/{first}/continue").status_code == 204
    app.set(first, status="failed")
    app.held = None
    for _ in range(DAILY_RUNS - 2):
        app.ask()
    limited = app.call("POST", json={"question": QUESTION})
    assert error_of(limited) == (429, "daily_limit")


def test_a_used_up_budget_pauses_it(app, items, monkeypatch) -> None:
    working = Script([rack(items)], [finish()], [finish()])

    def last_dollar(request):
        monkeypatch.setenv("DAILY_LIMIT_USD", "0.0001")
        return working(request)

    app.script = last_dollar
    run_id = app.ask()
    assert app.view(run_id)["status"] == "paused"
    assert error_of(app.call("POST", f"/{run_id}/continue")) == (503, "spending_limit")
    refused = app.call("POST", json={"question": QUESTION})
    assert error_of(refused) == (503, "spending_limit")
    monkeypatch.delenv("DAILY_LIMIT_USD")
    app.script = working
    app.call("POST", f"/{run_id}/continue")
    assert app.view(run_id)["status"] == "answered"


def test_only_the_asker_sees_a_run(app, items) -> None:
    app.script = Script(*until_approval(items))
    run_id = app.ask()
    approval = {"call_id": app.view(run_id)["pending"][0]["call_id"], "use": True}
    for user, role in [("user_2", "user"), ("admin_1", "admin")]:
        who = {"user": user, "role": role}
        assert error_of(app.call("GET", f"/{run_id}", **who)) == (404, "run_not_found")
        assert app.decide(run_id, approval, **who).status_code == 404
        assert app.call("POST", f"/{run_id}/continue", **who).status_code == 404
        assert app.call("GET", **who).json() == []
    [row] = app.call("GET").json()
    assert (row["id"], row["status"]) == (run_id, "waiting")


def test_a_withdrawn_manual_hides_the_result(app, items) -> None:
    app.script = Script(*until_approval(items))
    run_id = app.ask()
    with Session(app.engine) as session:
        session.execute(
            update(Document)
            .where(Document.item_id == items["Rings"])
            .values(status="withdrawn")
        )
        session.commit()
    page = app.view(run_id)
    assert (page["status"], page["pending"], page["documents"]) == ("withdrawn", [], [])


def test_unfinished_runs_are_forgotten_after_a_week(app, items) -> None:
    app.script = Script(*until_approval(items))
    run_id = app.ask()
    forget_runs(app.engine)
    assert app.view(run_id)["status"] == "waiting"
    app.set(run_id, touched_at=text("now() - interval '8 days'"))
    forget_runs(app.engine)
    page = app.view(run_id)
    assert (page["status"], page["pending"]) == ("expired", [])
    assert app.saved_steps() == 0


def test_a_late_write_is_refused(app) -> None:
    app.held = []
    run_id = app.ask()
    [(_, arguments)] = app.held
    app.set(run_id, status="expired")
    work(*arguments)
    assert app.view(run_id)["status"] == "expired"
