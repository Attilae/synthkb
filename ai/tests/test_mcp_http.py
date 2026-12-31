"""The MCP tools as the web app reaches them, over HTTP with its token."""

import logging

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine

from synthkb.api import create_app
from synthkb.embed import embedders_from_env
from synthkb.mcp_server import create_server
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
    result = call(client, "search_manuals", question="rise", limit=9)
    assert result["isError"]


def test_errors_say_nothing_about_the_database(client) -> None:
    result = call(client, "find_items", query="maths")
    assert result["isError"]
    assert result["content"][0]["text"] == "Error executing tool find_items"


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
