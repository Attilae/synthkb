"""The research agent: a scripted model behind the real client, and a real database."""

import json

import httpx
import pytest
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.types import Command
from sqlalchemy import select
from sqlalchemy.orm import Session

from synthkb.models import Chunk, Document, Expense, Item
from synthkb.rack import Rack
from synthkb.research import (
    MAX_STEPS,
    ToolProblem,
    check_limits,
    create_agent,
    first_state,
    research_model,
)
from synthkb.spending import LimitReached

QUESTION = "Do Maths and Rings fit in 84 HP?"
THREAD = {"configurable": {"thread_id": "1"}}


class Script:
    """Answers each request with the next list of (tool, arguments)."""

    def __init__(self, *replies) -> None:
        self.replies = list(replies)
        self.requests: list[dict] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(json.loads(request.content))
        calls = self.replies.pop(0) if len(self.replies) > 1 else self.replies[0]
        step = len(self.requests)
        message = {
            "role": "assistant",
            "content": None,
            "tool_calls": [
                {
                    "id": f"call_{step}_{n}",
                    "type": "function",
                    "function": {"name": name, "arguments": json.dumps(arguments)},
                }
                for n, (name, arguments) in enumerate(calls)
            ],
        }
        choice = {"index": 0, "finish_reason": "tool_calls", "message": message}
        usage = {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2}
        return httpx.Response(
            200,
            json={
                "id": "1",
                "object": "chat.completion",
                "created": 0,
                "model": "fake",
                "choices": [choice],
                "usage": {**usage, "cost": 0.0001},
            },
        )

    def told(self) -> str:
        """What the last request says about the calls before it."""
        messages = self.requests[-1]["messages"]
        return "\n".join(m["content"] for m in messages if m["role"] == "tool")


def start(engine, script: Script):
    client = httpx.Client(transport=httpx.MockTransport(script))
    model = research_model(client, "key", ["first", "second"])
    return create_agent(engine, {}, model, InMemorySaver())


@pytest.fixture
def items(engine) -> dict[str, int]:
    """Maths has a confirmed width. Rings only says it in its manual."""
    ids = {}
    with Session(engine) as session:
        for number, (name, text) in enumerate(
            [("Maths", "Maths is 20 HP wide."), ("Rings", "Rings is 14 HP wide.")]
        ):
            document = Document(
                item=Item(maker="Maker", name=name, kind="module"),
                sha256=f"{number:064x}",
                uploaded_by="user_1",
                status="published",
                chunks=[Chunk(position=0, page=5, text=text)],
            )
            session.add(document)
            session.flush()
            if name == "Maths":
                document.item.specs = {"hp": {"value": 20, "page": 5}}
                document.item.specs_document_id = document.id
                document.item.specs_verified_by = "admin_1"
            ids[name] = document.item_id
        session.commit()
    return ids


def search(item_id):
    return ("search_manuals", {"question": "How wide is it?", "item_id": item_id})


def propose(item_id, **changes):
    arguments = {
        "item_id": item_id,
        "field": "hp",
        "value": 14,
        "source": 1,
        "quote": "Rings is 14 HP wide",
    }
    return ("propose_spec", arguments | changes)


def rack(items, row_hp=84):
    picks = [{"item_id": item_id} for item_id in items.values()]
    return ("check_rack", {"modules": picks, "rack": {"row_hp": [row_hp]}})


def finish(evidence="stated", title="", points=()):
    return ("answer", {"evidence": evidence, "title": title, "points": list(points)})


def test_a_missing_spec_waits_for_a_person(engine, items) -> None:
    script = Script(
        [rack(items)],
        [search(items["Rings"])],
        [propose(items["Rings"])],
        [rack(items)],
        [finish()],
    )
    agent = start(engine, script)
    paused = agent.invoke(first_state(QUESTION), THREAD)
    assert paused["report"]["width_hp"]["status"] == "unknown"
    assert paused["result"] is None
    [proposal] = agent.get_state(THREAD).interrupts[0].value
    assert (proposal["item"], proposal["value"]) == ("Maker Rings", 14)
    assert (proposal["page"], proposal["quote"]) == (5, "Rings is 14 HP wide")
    assert len(script.requests) == 3  # nothing is paid for while it waits

    done = agent.invoke(Command(resume=[{"use": True}]), THREAD)
    assert done["result"] == {"status": "answered", "title": "It fits: width", "points": []}
    assert done["report"]["width_hp"]["used"] == 34
    assert (done["steps"], done["cost"]) == (5, pytest.approx(0.0005))
    with Session(engine) as session:
        assert session.get_one(Item, items["Rings"]).specs is None
        costs = session.scalars(select(Expense.cost)).all()
    assert costs == pytest.approx([0.0001] * 5)


def test_a_question_with_a_limit_is_sent_back_to_the_rack_check(engine, items) -> None:
    script = Script([finish("absent")], [rack(items)], [finish()], [finish()])
    done = start(engine, script).invoke(first_state(QUESTION), THREAD)
    assert "the question states a limit" in script.told()
    assert done["result"]["title"] == "Not certain: width"

    # It may have been another kind of question, so only once.
    script = Script([finish("absent")])
    done = start(engine, script).invoke(first_state(QUESTION), THREAD)
    assert (done["steps"], done["result"]["status"]) == (2, "not_found")


def test_it_is_sent_back_once_to_look_for_a_missing_spec(engine, items) -> None:
    script = Script([rack(items)], [finish()], [finish()])
    done = start(engine, script).invoke(first_state(QUESTION), THREAD)
    assert f"hp of Maker Rings (item {items['Rings']})" in script.told()
    assert "nobody was asked" in script.told()
    assert done["result"]["title"] == "Not certain: width"
    assert done["steps"] == 3


def test_the_model_says_nothing_next_to_a_rack_check(engine, items) -> None:
    quote = {"source": 1, "quote": "Rings is 14 HP wide"}
    point = {"text": "Each exceeds 14 HP", "citations": [quote]}
    script = Script(
        [search(items["Rings"])],
        [propose(items["Rings"])],
        [rack(items)],
        [finish(title="They do not fit", points=[point])],
    )
    agent = start(engine, script)
    agent.invoke(first_state(QUESTION), THREAD)
    done = agent.invoke(Command(resume=[{"use": True}]), THREAD)
    assert done["result"] == {"status": "answered", "title": "It fits: width", "points": []}


def test_a_refused_spec_stays_unknown(engine, items) -> None:
    script = Script(
        [search(items["Rings"])],
        [propose(items["Rings"])],
        [propose(items["Rings"]), rack(items)],
        [finish()],
    )
    agent = start(engine, script)
    agent.invoke(first_state(QUESTION), THREAD)
    done = agent.invoke(Command(resume=[{"use": False}]), THREAD)
    assert "already asked" in script.told()
    assert done["result"]["title"] == "Not certain: width"
    assert done["report"]["width_hp"]["not_stated"] == ["Maker Rings"]


def test_a_person_can_correct_a_value(engine, items) -> None:
    script = Script(
        [search(items["Rings"])], [propose(items["Rings"])], [rack(items)], [finish()]
    )
    agent = start(engine, script)
    agent.invoke(first_state(QUESTION), THREAD)
    done = agent.invoke(Command(resume=[{"use": True, "value": 70}]), THREAD)
    assert done["result"]["title"] == "It does not fit: width"
    assert done["decided"][0]["corrected"] is True


@pytest.mark.parametrize(
    ("changes", "problem"),
    [
        ({"value": 12}, "does not state 12"),
        ({"field": "current_plus_12v_ma"}, "does not state 14 mA"),
        ({"quote": "Rings is 14 HP deep"}, "word for word"),
        ({"source": 9}, "no source 9"),
        ({"value": -1}, "greater than or equal"),
    ],
)
def test_nobody_is_asked_about_an_unproven_value(engine, items, changes, problem) -> None:
    script = Script(
        [search(items["Rings"])],
        [propose(items["Rings"], **changes)],
        [finish("absent")],
    )
    agent = start(engine, script)
    done = agent.invoke(first_state(QUESTION), THREAD)
    assert problem in script.told()
    assert done["result"]["status"] == "not_found"


def test_confirmed_specs_and_other_products_are_refused(engine, items) -> None:
    script = Script(
        [search(items["Rings"])], [propose(items["Maths"])], [finish("absent")]
    )
    start(engine, script).invoke(first_state(QUESTION), THREAD)
    assert "already confirmed 20" in script.told()

    script = Script(
        [search(items["Maths"])], [propose(items["Rings"])], [finish("absent")]
    )
    start(engine, script).invoke(first_state(QUESTION), THREAD)
    assert "source 1 is about Maker Maths" in script.told()


def test_the_model_cannot_invent_a_limit(engine, items) -> None:
    script = Script([rack(items, row_hp=104)], [finish("absent")])
    done = start(engine, script).invoke(first_state(QUESTION), THREAD)
    assert "104 is not in the question" in script.told()
    assert done["report"] is None


def test_amps_in_the_question_may_become_milliamps() -> None:
    check_limits(Rack(row_hp=[84, 84], plus_12v_ma=1200), "Two rows of 84 HP and 1.2 A")
    with pytest.raises(ToolProblem):
        check_limits(Rack(plus_12v_ma=1200), "Is 2 A enough?")


def test_answers_are_checked_like_ordinary_ones(engine, items) -> None:
    def point(text):
        quote = {"source": 1, "quote": "Rings is 14 HP wide"}
        return {"text": text, "citations": [quote]}

    script = Script(
        [search(items["Rings"])],
        [finish(title="14 HP", points=[point("It is 16 HP wide")])],
        [finish(title="14 HP", points=[point("It is 14 HP wide")])],
    )
    done = start(engine, script).invoke(first_state("How wide is Rings?"), THREAD)
    assert "16 is not in the sources" in script.told()
    assert done["result"]["title"] == "14 HP"
    assert done["result"]["points"][0]["citations"][0]["page"] == 5


def test_a_wrong_answer_is_never_shown(engine, items) -> None:
    point = {"text": "It is wide", "citations": [{"source": 1, "quote": "made up"}]}
    script = Script([search(items["Rings"])], [finish(title="Yes", points=[point])])
    done = start(engine, script).invoke(first_state("Is Rings wide?"), THREAD)
    assert done["result"] == {"status": "failed", "title": None, "points": []}


def test_answer_waits_for_the_other_results(engine, items) -> None:
    script = Script([search(items["Rings"]), finish("absent")], [finish("absent")])
    start(engine, script).invoke(first_state(QUESTION), THREAD)
    assert "call answer alone" in script.told()


def test_it_stops_after_a_fixed_number_of_steps(engine, items) -> None:
    script = Script([("find_items", {"query": "rings"})])
    done = start(engine, script).invoke(first_state(QUESTION), THREAD)
    assert len(script.requests) == done["steps"] == MAX_STEPS
    assert done["result"]["status"] == "failed"


def test_the_budget_stops_a_run_that_can_go_on_later(engine, items, monkeypatch) -> None:
    script = Script([search(items["Rings"])], [finish("absent")])
    agent = start(engine, script)
    monkeypatch.setenv("DAILY_LIMIT_USD", "0.00505")
    with pytest.raises(LimitReached):
        agent.invoke(first_state(QUESTION), THREAD)
    assert len(script.requests) == 1
    monkeypatch.delenv("DAILY_LIMIT_USD")
    assert agent.invoke(None, THREAD)["result"]["status"] == "not_found"


def test_requests_are_private_and_name_every_model(engine, items) -> None:
    script = Script([finish("absent")])
    start(engine, script).invoke(first_state("How wide is Rings?"), THREAD)
    [request] = script.requests
    assert request["models"] == ["first", "second"]
    assert request["provider"] == {"require_parameters": True, "data_collection": "deny"}
    assert request["tool_choice"] == "required"
    assert "temperature" not in request
    assert len(request["tools"]) == 6
