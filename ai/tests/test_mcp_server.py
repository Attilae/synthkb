"""The MCP tools, called by a real client connected in the same process."""

import asyncio
import os
import sys

import pytest
from mcp import Client, StdioServerParameters
from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session

from synthkb.catalog import CatalogItem
from synthkb.mcp_server import create_server, matching
from synthkb.models import Chunk, Document, DocumentStatus, Item

SPECS = {
    "hp": {"value": 20, "page": 3},
    "current_plus_12v_ma": {"value": 60, "page": 3},
    "current_minus_12v_ma": {"value": 50, "page": 3},
}


def call(engine, tool: str, **arguments):
    async def run():
        async with Client(create_server(engine, {})) as client:
            return await client.call_tool(tool, arguments)

    return asyncio.run(run())


def data(result):
    assert not result.is_error, result.content
    found = result.structured_content
    return found["result"] if set(found) == {"result"} else found


@pytest.fixture
def maths(engine) -> int:
    with Session(engine) as session:
        for number, status in enumerate(
            (DocumentStatus.PUBLISHED, DocumentStatus.WITHDRAWN)
        ):
            document = Document(
                item=Item(
                    maker="Make Noise", name=["Maths", "Wogglebug"][number], kind="module"
                ),
                sha256=f"{number:064x}",
                uploaded_by="user_1",
                status=status,
                chunks=[Chunk(position=0, page=7, text="The rise knob sets the time.")],
            )
            session.add(document)
            session.flush()
            document.item.specs = SPECS
            document.item.specs_document_id = document.id
            document.item.specs_verified_by = "admin_1"
        session.commit()
        return session.query(Item.id).filter_by(name="Maths").scalar()


def test_every_tool_is_described_and_read_only() -> None:
    async def run():
        async with Client(create_server(create_engine("postgresql+psycopg://"), {})) as c:
            return (await c.list_tools()).tools

    tools = asyncio.run(run())
    assert {tool.name for tool in tools} == {
        "find_items",
        "get_specs",
        "search_manuals",
        "check_rack",
    }
    assert all(tool.description and tool.annotations.read_only_hint for tool in tools)


def test_items_are_found_by_any_name_and_misspelled_ones_last() -> None:
    items = [
        CatalogItem(
            id=n,
            maker=maker,
            name=name,
            kind="module",
            aliases=aliases,
            functions=[],
            hp=None,
            picture=None,
        )
        for n, (maker, name, aliases) in enumerate(
            [
                ("Make Noise", "Maths", []),
                ("Make Noise", "Morphagene", []),
                ("ALM", "Pamela's PRO Workout", ["Pam"]),
            ]
        )
    ]

    def ids(query: str) -> list[int]:
        return [item.id for item in matching(items, query)]

    assert ids("make noise") == [0, 1]
    assert ids("noise MATHS") == [0]
    assert ids("pam") == [2]
    assert ids("Morphagen") == ids("Morhpagene") == [1]
    assert ids("Plaits") == ids("?") == []


def test_only_published_items_are_served(engine, maths) -> None:
    [item] = data(call(engine, "find_items", query="make noise"))
    assert item["id"] == maths
    page = data(call(engine, "get_specs", item_id=maths))
    assert page["specs"]["hp"] == {"value": 20, "page": 3}
    found = data(call(engine, "search_manuals", question="What does rise do?"))
    assert [(row["item"]["id"], row["page"]) for row in found["results"]] == [(maths, 7)]
    assert found["degraded"] is True


def test_a_rack_is_checked(engine, maths) -> None:
    report = data(
        call(
            engine,
            "check_rack",
            modules=[{"item_id": maths, "quantity": 2}],
            rack={"row_hp": [84], "plus_12v_ma": 100, "plus_5v_ma": 500},
        )
    )
    assert report["width_hp"]["status"] == "fits"
    assert [rail["status"] for rail in report["power_ma"]] == [
        "does_not_fit",
        "not_checked",
        "unknown",
    ]


def test_unknown_items_are_an_error_the_model_can_read(engine, maths) -> None:
    for tool, arguments in (
        ("get_specs", {"item_id": 999_999}),
        ("check_rack", {"modules": [{"item_id": 999_999}], "rack": {}}),
    ):
        result = call(engine, tool, **arguments)
        assert result.is_error
        assert "no published item with id 999999" in result.content[0].text


def test_tools_cannot_write(engine, maths, monkeypatch) -> None:
    def write(session):
        session.execute(text("DELETE FROM chunks"))
        session.commit()
        return []

    monkeypatch.setattr("synthkb.mcp_server.list_catalog", write)
    assert call(engine, "find_items", query="maths").is_error
    with Session(engine) as session:
        assert session.query(Chunk).count() == 2


def test_the_command_speaks_mcp_over_stdio(engine, maths) -> None:
    """Anything printed to stdout by mistake would break this."""
    server = StdioServerParameters(
        command=sys.executable,
        args=["-c", "from synthkb.cli import app; app()", "mcp"],
        env={
            "PATH": os.environ["PATH"],
            "DATABASE_URL": engine.url.render_as_string(hide_password=False),
        },
    )

    async def run():
        async with Client(server) as client:
            return await client.call_tool("find_items", {"query": "maths"})

    [item] = data(asyncio.run(run()))
    assert item["id"] == maths
