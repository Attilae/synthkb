import asyncio
import json
from collections.abc import Callable, Iterator
from email.message import Message
from http.server import BaseHTTPRequestHandler, HTTPServer
from threading import Thread

import httpx
import pytest
from opentelemetry import trace
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter

from fake_openrouter import fake_extractor
from synthkb import tracing
from synthkb.answers import Source, openrouter_writer, write_answer
from synthkb.details import openrouter_reader
from synthkb.extract import ManualPage
from synthkb.patches import openrouter_patch_writer, suggest
from synthkb.web_research import Review, Web

QUESTION = "secret-question about the LFO"
MANUAL = "secret-manual text: the LFO runs at 7Hz"
REPLY = "secret-reply"
SOURCE = Source(
    kind="passage", item_id=1, item="Make Noise Maths", document_id=1, page=3, text=MANUAL
)


@pytest.fixture
def sent(request) -> Iterator[Callable[[], list]]:
    """The spans that were sent. The parameter says whether content may be."""
    exporter = InMemorySpanExporter()
    provider = tracing.send_to(exporter, content=getattr(request, "param", False))

    def spans() -> list:
        provider.force_flush()
        return list(exporter.get_finished_spans())

    yield spans
    tracing.stop()
    provider.shutdown()


def client(content: str, status: int = 200) -> httpx.Client:
    message = {"role": "assistant", "content": content}
    body = {
        "id": "1",
        "object": "chat.completion",
        "created": 1,
        "model": "maker/model",
        "choices": [{"index": 0, "finish_reason": "stop", "message": message}],
        "usage": {
            "prompt_tokens": 10,
            "completion_tokens": 5,
            "total_tokens": 15,
            "cost": 0.002,
        },
    }
    handler = httpx.MockTransport(lambda _: httpx.Response(status, json=body))
    return httpx.Client(transport=handler)


def draft(quote: str) -> str:
    point = {"text": "It runs at 7Hz", "citations": [{"source": 1, "quote": quote}]}
    return json.dumps({"evidence": "stated", "title": REPLY, "points": [point]})


def ask(content: str, status: int = 200):
    write = openrouter_writer(client(content, status), "key", ["maker/model"])
    return write_answer(QUESTION, lambda: ([SOURCE], [1]), write, answer_id=12)


def everything(spans: list) -> str:
    return " ".join(span.to_json() for span in spans)


def metadata(span) -> dict:
    prefix = "langfuse.observation.metadata."
    return {
        key.removeprefix(prefix): value
        for key, value in span.attributes.items()
        if key.startswith(prefix)
    }


def test_an_answer_is_one_trace_with_its_cost(sent) -> None:
    assert ask(draft(MANUAL)).checked is not None
    spans = {span.name: span for span in sent()}
    assert set(spans) == {"answer", "find sources", "write answer", "check quotes"}
    root = spans.pop("answer")
    assert root.parent is None
    assert {span.parent.span_id for span in spans.values()} == {root.context.span_id}
    assert metadata(root)["status"] == "answered"
    assert metadata(root)["answer_id"] == 12
    call = spans["write answer"].attributes
    assert call["langfuse.observation.type"] == "generation"
    assert call["llm.model_name"] == "maker/model"
    assert call["llm.token_count.prompt"] == 10
    assert call["llm.cost.total"] == call["gen_ai.usage.cost"] == 0.002


def test_langfuse_never_gets_what_people_manuals_or_models_wrote(sent) -> None:
    ask(draft(MANUAL))
    # Both attempts are refused, and the reason quotes the draft.
    assert ask(draft("secret-made-up quote")).error is not None
    assert ask(REPLY).error is not None  # not JSON
    assert ask(draft(MANUAL), status=500).error is not None

    def fail() -> None:
        raise RuntimeError(QUESTION)

    with pytest.raises(RuntimeError):
        write_answer(QUESTION, fail, lambda _: None)

    messages = [{"role": "user", "content": MANUAL}]
    for reader in (openrouter_reader, openrouter_patch_writer):
        with pytest.raises(ValueError):
            reader(client(REPLY), "key", ["maker/model"])(messages)
    patches = openrouter_patch_writer(client('{"patches": []}'), "key", ["m"])
    suggest([SOURCE], {1: 1}, QUESTION, [REPLY], patches)
    asyncio.run(fake_extractor().extract([ManualPage(page=1, text=MANUAL)]))

    web = Web(client(REPLY), "key", ["maker/model"])
    web.search(QUESTION)
    with pytest.raises(ValueError):
        web.ask("review report", MANUAL, QUESTION, Review)

    spans = sent()
    names = {span.name for span in spans}
    assert {"read details", "suggest patches", "patches", "extract specs"} <= names
    assert {"search the web", "review report"} <= names
    assert "secret" not in everything(spans)
    assert not any(span.events for span in spans)
    failed = [span for span in spans if span.name == "answer" and not span.status.is_ok]
    assert {span.status.description for span in failed} >= {"Unsupported", "RuntimeError"}


@pytest.mark.parametrize("sent", [True], indirect=True)
def test_evaluations_keep_the_content(sent) -> None:
    ask(draft(MANUAL))
    text = everything(sent())
    assert QUESTION in text and MANUAL in text and REPLY in text


def test_other_libraries_cannot_send_spans(sent) -> None:
    with trace.get_tracer("fastapi").start_as_current_span("GET /secret"):
        pass
    assert sent() == []


def test_nothing_is_sent_without_both_settings(monkeypatch, caplog) -> None:
    monkeypatch.delenv("LANGFUSE_SECRET_KEY", raising=False)
    # As on Railway, where a variable without a value is empty.
    monkeypatch.setenv("LANGFUSE_PROJECT_ID", "")
    assert tracing.start_from_env("api") is None
    assert not caplog.records
    monkeypatch.setenv("LANGFUSE_PROJECT_ID", "project")
    assert tracing.start_from_env("api") is None
    assert "needs both" in caplog.text


def test_langfuse_is_sent_the_key_and_no_content(monkeypatch) -> None:
    got: list[tuple[str, Message, bytes]] = []

    class Langfuse(BaseHTTPRequestHandler):
        def do_POST(self) -> None:
            body = self.rfile.read(int(self.headers["Content-Length"]))
            got.append((self.path, self.headers, body))
            self.send_response(200)
            self.end_headers()

        def log_message(self, *_: object) -> None:
            pass

    server = HTTPServer(("127.0.0.1", 0), Langfuse)
    Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setenv("LANGFUSE_SECRET_KEY", "sk-lf-1")
    monkeypatch.setenv("LANGFUSE_PROJECT_ID", "project")
    monkeypatch.setenv("LANGFUSE_BASE_URL", f"http://127.0.0.1:{server.server_port}/")
    provider = tracing.start_from_env("api")
    try:
        ask(draft(MANUAL))
        provider.force_flush()
    finally:
        tracing.stop()
        provider.shutdown()
        server.shutdown()
        server.server_close()
    [(path, headers, body)] = got
    assert path == "/api/public/otel/v1/traces"
    assert headers["Authorization"] == "Bearer sk-lf-1"
    assert headers["langfuse-project-id"] == "project"
    assert b"write answer" in body
    assert b"secret" not in body


def test_an_unreachable_langfuse_does_not_stop_answers(monkeypatch) -> None:
    monkeypatch.setenv("LANGFUSE_SECRET_KEY", "sk-lf-1")
    monkeypatch.setenv("LANGFUSE_PROJECT_ID", "project")
    monkeypatch.setenv("LANGFUSE_BASE_URL", "http://127.0.0.1:9")
    provider = tracing.start_from_env("api")
    try:
        assert ask(draft(MANUAL)).checked is not None
    finally:
        tracing.stop()
        provider.shutdown()
