"""The LlamaIndex parts: what is sent to the model, what it costs, and the steps."""

import json
import logging

import httpx
import pytest
from sqlalchemy.orm import Session

from fake_openrouter import fake_writer
from synthkb.answers import DraftAnswer, Source, Unsupported, write_answer
from synthkb.answers import openrouter_writer as make_writer
from synthkb.models import Chunk, Document, Item
from synthkb.openrouter import URL
from synthkb.retrieval import BestOfEachSearch, ManualRetriever

TEXT = "It is 20 HP  wide.\n\n\u2212 and \u201cdeep\u201d "
SOURCE = Source("passage", 1, "Make Noise Maths", 1, 6, TEXT, chunk_id=7)
MESSAGES = [{"role": "system", "content": "s"}, {"role": "user", "content": "u"}]


def draft(quote="It is 20 HP", evidence="stated") -> dict:
    point = {"text": "It is 20 HP", "citations": [{"source": 1, "quote": quote}]}
    return {"evidence": evidence, "title": "20 HP", "points": [point]}


def reply(content, finish_reason="stop", cost=0.001) -> httpx.Response:
    message = {"role": "assistant", "content": json.dumps(content)}
    return httpx.Response(
        200,
        json={
            "model": "maker/second",
            "choices": [{"finish_reason": finish_reason, "message": message}],
            "usage": {"cost": cost},
        },
    )


class OpenRouter:
    """The network behind the real client. Gives its replies in turn."""

    def __init__(self, *replies: httpx.Response | Exception) -> None:
        self.replies = list(replies)
        self.requests: list[httpx.Request] = []
        client = httpx.Client(transport=httpx.MockTransport(self.answer))
        self.write = make_writer(client, "key", ["maker/first", "maker/second"])

    def answer(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        result = self.replies.pop(0)
        if isinstance(result, Exception):
            raise result
        return result

    def body(self, number: int) -> dict:
        return json.loads(self.requests[number].content)


def test_the_request_is_private_strict_and_names_every_model() -> None:
    network = OpenRouter(reply(draft()))
    result = network.write(MESSAGES)
    assert result == (DraftAnswer.model_validate(draft()), "maker/second", 0.001)

    assert str(network.requests[0].url) == URL
    assert network.requests[0].headers["Authorization"] == "Bearer key"
    body = network.body(0)
    schema = body.pop("response_format")["json_schema"]
    assert schema["strict"] is True
    assert schema["schema"]["additionalProperties"] is False
    # Everything else, so a new default of LlamaIndex does not go unnoticed.
    assert body == {
        "model": "maker/first",
        "models": ["maker/first", "maker/second"],
        "messages": MESSAGES,
        "max_tokens": 8192,
        "stream": False,
        "reasoning": {"effort": "low"},
        "provider": {"require_parameters": True, "data_collection": "deny"},
    }


@pytest.mark.parametrize(
    "failure",
    [
        httpx.Response(429),
        httpx.Response(500),
        httpx.ReadTimeout("slow"),
        httpx.Response(200, json={"error": {"message": "provider is down"}}),
        reply(draft(), finish_reason="length"),
        reply("not a draft"),
        httpx.Response(200, text="not JSON"),
    ],
)
def test_a_failed_call_is_not_repeated(failure) -> None:
    """Only one call was reserved, so a hidden retry would pass the limit."""
    network = OpenRouter(failure, reply(draft()))
    written = write_answer("How wide?", lambda: ([SOURCE], [1]), network.write)
    assert len(network.requests) == 1
    assert written.error is not None
    assert (written.cost, written.item_ids) == (None, [1])


def test_the_reason_of_a_reported_error_is_logged(caplog) -> None:
    body = {"error": {"message": "provider is down"}}
    network = OpenRouter(httpx.Response(200, json=body))
    with caplog.at_level(logging.WARNING), pytest.raises(TypeError):
        network.write(MESSAGES)
    assert "provider is down" in caplog.text


def test_a_failed_connection_says_why() -> None:
    with pytest.raises(httpx.ReadTimeout, match="slow"):
        OpenRouter(httpx.ReadTimeout("slow")).write(MESSAGES)


def test_a_refused_draft_is_sent_back_and_both_calls_are_paid() -> None:
    network = OpenRouter(reply(draft("made up")), reply(draft()))
    written = write_answer("How wide?", lambda: ([SOURCE], [1]), network.write)
    assert written.error is None
    assert written.checked.title == "20 HP"
    assert (written.cost, written.model) == (0.002, "maker/second")
    first, second = network.body(0)["messages"], network.body(1)["messages"]
    assert second[: len(first)] == first
    assert [message["role"] for message in second[len(first) :]] == [
        "assistant",
        "user",
    ]
    assert "made up" in second[-1]["content"]


def test_a_second_refusal_is_the_end() -> None:
    network = OpenRouter(*[reply(draft("made up"))] * 3)
    written = write_answer("How wide?", lambda: ([SOURCE], [1]), network.write)
    assert isinstance(written.error, Unsupported)
    assert (len(network.requests), written.cost) == (2, 0.002)


def test_without_sources_or_evidence_there_is_no_answer() -> None:
    network = OpenRouter(reply(draft(evidence="absent")))
    written = write_answer("How wide?", lambda: ([], [1]), network.write)
    assert (network.requests, written.cost, written.checked) == ([], 0, None)

    written = write_answer("How wide?", lambda: ([SOURCE], [1]), network.write)
    assert (written.error, written.checked, written.cost) == (None, None, 0.001)


def test_the_model_of_the_browser_tests_answers() -> None:
    source = SOURCE._replace(text="The oscillate button repeats")
    found = write_answer("Does it oscillate?", lambda: ([source], [1]), fake_writer())
    assert (found.error, found.checked.title) == (None, "Here it is")
    missing = write_answer("Any bluetooth?", lambda: ([source], [1]), fake_writer())
    assert (missing.error, missing.checked) == (None, None)


def test_an_error_while_finding_sources_is_raised() -> None:
    def find():
        raise LookupError("no database")

    with pytest.raises(LookupError, match="no database"):
        write_answer("How wide?", find, OpenRouter().write)


def test_the_retriever_keeps_text_and_twins_as_they_are(engine) -> None:
    """Quotes are compared with the text, and LlamaIndex drops equal nodes."""
    with Session(engine) as session:
        document = Document(
            item=Item(maker="Make Noise", name="Maths", kind="module"),
            sha256="0" * 64,
            status="published",
            uploaded_by="user_1",
            chunks=[Chunk(position=n, page=6, text=TEXT) for n in range(2)],
        )
        session.add(document)
        session.commit()
        nodes = ManualRetriever(session, None, limit=5, search=1).retrieve("wide")
        assert [node.text for node in nodes] == [TEXT, TEXT]
        assert {int(node.node_id) for node in nodes} == {
            chunk.id for chunk in document.chunks
        }
        assert nodes[0].metadata["page"] == 6

        def backwards(question: str, texts: list[str]) -> list[int]:
            assert texts == [f"Make Noise Maths manual\n{TEXT}"] * 2
            return [1, 0]

        best = BestOfEachSearch(rerank=backwards, keep=[5, 1])
        kept = best.postprocess_nodes(nodes, query_str="wide")
        assert [node.node_id for node in kept] == [nodes[1].node_id]
