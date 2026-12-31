"""The MCP tools as the web app reaches them, over HTTP with its token."""

import logging
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from functools import partial

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, func, select, update
from sqlalchemy.orm import Session

from synthkb.api import create_app
from synthkb.assistants import count_call, forget_calls
from synthkb.embed import embedders_from_env
from synthkb.mcp_server import create_server
from synthkb.models import EMBEDDING_DIMENSIONS, AssistantCall, Expense
from test_mcp_server import maths  # noqa: F401
from tokens import SECRET, auth

HEADERS = {
    "Accept": "application/json, text/event-stream",
    "MCP-Protocol-Version": "2025-06-18",
}


@pytest.fixture
def database():
    """Nothing answers there, which only matters once a tool runs."""
    return create_engine("postgresql+psycopg://127.0.0.1:1/none")


@pytest.fixture
def client(database, monkeypatch):
    monkeypatch.setenv("AUTH_TOKEN_SECRET", SECRET)
    monkeypatch.setattr("synthkb.mcp_http.get_engine", lambda: database)
    app = create_app(lambda: None)
    app.dependency_overrides[embedders_from_env] = lambda: {}
    # As on Railway, where the host is not a local one.
    with TestClient(app, base_url="http://api.railway.internal:8000") as client:
        yield client


def send(client, method: str, headers, **params):
    body = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}
    return client.post("/mcp", json=body, headers=HEADERS | headers)


def call(client, tool: str, **arguments):
    response = send(client, "tools/call", auth(), name=tool, arguments=arguments)
    assert response.status_code == 200
    return response.json()["result"]


def test_only_accounts_get_in(client) -> None:
    visitor = auth(
        role="visitor", sub="visitor:00000001-0000-4000-8000-000000000000", address="a" * 64
    )
    for headers in ({}, {"Authorization": "Bearer x"}, visitor, auth(aud="other")):
        response = send(client, "tools/list", headers)
        assert response.status_code == 401
        assert response.json() == {"detail": {"error": "invalid_token"}}
    assert send(client, "tools/list", auth()).status_code == 200


def test_it_serves_the_same_tools_with_fewer_passages(client) -> None:
    tools = send(client, "tools/list", auth()).json()["result"]["tools"]
    schemas = {tool["name"]: tool["inputSchema"]["properties"] for tool in tools}
    assert set(schemas) == {"find_items", "get_specs", "search_manuals", "check_rack"}
    assert schemas["search_manuals"]["limit"]["maximum"] == 8


def test_errors_say_nothing_about_the_database(client) -> None:
    result = call(client, "find_items", query="maths")
    assert result["isError"]
    assert result["content"][0]["text"] == "Synth KB is not available right now."


def test_logging_of_the_api_stays_as_it_was(monkeypatch) -> None:
    root = logging.getLogger()
    monkeypatch.setattr(root, "handlers", [])
    monkeypatch.setattr(root, "level", logging.WARNING)
    create_server(create_engine("postgresql+psycopg://"), {})
    assert (root.handlers, root.level) == ([], logging.WARNING)


def test_the_api_starts_without_a_key_for_embeddings(monkeypatch, caplog) -> None:
    monkeypatch.delenv("VOYAGE_API_KEY", raising=False)
    embedders_from_env.cache_clear()
    with caplog.at_level(logging.WARNING), TestClient(create_app(lambda: None)) as client:
        assert client.get("/openapi.json").status_code == 200
    assert "VOYAGE_API_KEY is not set" in caplog.text


class TestWithManuals:
    @pytest.fixture
    def database(self, engine):
        return engine

    def test_published_manuals_are_found(self, client, maths) -> None:  # noqa: F811
        [item] = call(client, "find_items", query="make noise")["structuredContent"][
            "result"
        ]
        assert item["id"] == maths
        found = call(client, "search_manuals", question="What does rise do?")
        [row] = found["structuredContent"]["results"]
        assert (row["item"]["id"], row["page"]) == (maths, 7)
        assert call(client, "search_manuals", question="rise", limit=9)["isError"]

    def test_calls_are_counted_per_person_and_forgotten_after_a_day(
        self, client, engine, maths, monkeypatch, caplog  # noqa: F811
    ) -> None:
        monkeypatch.setattr("synthkb.assistants.DAILY_CALLS", 4)
        monkeypatch.setattr("synthkb.assistants.DAILY_SEARCHES", 2)
        caplog.set_level(logging.INFO, "synthkb.assistants")
        search = partial(call, client, "search_manuals", question="my secret question")
        send(client, "tools/list", auth())
        assert [search()["isError"] for _ in range(3)] == [False, False, True]
        refused = search()["content"][0]["text"]
        assert "all 2 searches" in refused and "other tools still work" in refused
        # Refused ones were free. Unknown tools are not.
        assert not call(client, "find_items", query="maths")["isError"]
        send(client, "tools/call", auth(), name="my secret tool", arguments={})
        assert "all 4 calls" in call(client, "find_items", query="maths")["content"][0]["text"]
        other = send(
            client,
            "tools/call",
            auth(sub="user_2"),
            name="find_items",
            arguments={"query": "maths"},
        )
        assert not other.json()["result"]["isError"]

        with Session(engine) as session:
            tools = session.scalars(
                select(AssistantCall.tool)
                .where(AssistantCall.user_id == "user_1")
                .order_by(AssistantCall.id)
            ).all()
            assert tools == ["search_manuals", "search_manuals", "find_items", "unknown"]
            session.execute(
                update(AssistantCall)
                .where(AssistantCall.user_id == "user_1")
                .values(created_at=func.now() - timedelta(days=1))
            )
            session.commit()
        assert not call(client, "find_items", query="maths")["isError"]
        forget_calls(engine)
        with Session(engine) as session:
            assert session.scalar(select(func.count()).select_from(AssistantCall)) == 2

        lines = [r.getMessage() for r in caplog.records if r.name == "synthkb.assistants"]
        assert re.fullmatch(r"assistant used search_manuals: ok in \d+ ms", lines[0])
        assert "search_manuals: limit" in lines[2]
        assert not re.search("secret|user_", " ".join(lines))

    def test_calls_at_once_cannot_pass_the_limit(self, engine, monkeypatch) -> None:
        monkeypatch.setattr("synthkb.assistants.DAILY_CALLS", 3)
        with ThreadPoolExecutor(8) as pool:
            refused = list(
                pool.map(lambda _: count_call(engine, "user_1", "find_items"), range(12))
            )
        assert refused.count(None) == 3

    def test_searches_match_words_when_the_budget_is_used_up(
        self, engine, maths, monkeypatch  # noqa: F811
    ) -> None:
        asked = []

        class Embedder:
            def embed_query(self, text):
                asked.append(text)
                return [1.0] + [0.0] * (EMBEDDING_DIMENSIONS - 1)

        monkeypatch.setenv("AUTH_TOKEN_SECRET", SECRET)
        monkeypatch.setattr("synthkb.mcp_http.get_engine", lambda: engine)
        app = create_app(lambda: None)
        app.dependency_overrides[embedders_from_env] = lambda: {"embedding": Embedder()}
        with TestClient(app) as client:

            def search():
                return call(client, "search_manuals", question="rise")["structuredContent"]

            assert search()["degraded"] is False
            with Session(engine) as session:
                [expense] = session.scalars(select(Expense))
                assert (expense.kind, expense.cost) == ("assistant_search", 0.00003)
            monkeypatch.setenv("DAILY_LIMIT_USD", "0.00004")
            found = search()
        assert found["degraded"] is True
        assert found["results"][0]["page"] == 7
        assert len(asked) == 1
