"""What each answer or model call did, sent to Langfuse in production and to Phoenix
in evaluations. Both read OpenTelemetry. Nothing is sent unless one is set up.

Langfuse only gets numbers and our own labels. What people wrote, what manuals say and
what models answered goes through `text`, `write_input` and `write_output`, which only
work when the receiver may have content: Phoenix on your own computer.
"""

import json
import logging
import os
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from typing import Any, Literal

from opentelemetry import trace
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor, SpanExporter
from opentelemetry.trace import Span, Status, StatusCode, Tracer

LANGFUSE_URL = "https://cloud.langfuse.com"  # its servers in the EU
EXPORT_SECONDS = 5
# How Langfuse calls the kinds that Phoenix knows.
KINDS = {
    "CHAIN": "chain",
    "LLM": "generation",
    "RETRIEVER": "retriever",
    "GUARDRAIL": "guardrail",
    "AGENT": "agent",
}
Kind = Literal["CHAIN", "LLM", "RETRIEVER", "GUARDRAIL", "AGENT"]

logger = logging.getLogger(__name__)

_off: Tracer = trace.NoOpTracer()
_tracer = _off
_with_content = False


def send_to(
    exporter: SpanExporter,
    *,
    content: bool = False,
    resource: Mapping[str, str] | None = None,
) -> TracerProvider:
    """Start sending. The provider can `force_flush` and `shutdown`.

    It is never made the global one of OpenTelemetry. Libraries that find a global
    one, such as FastAPI, would send spans of their own that nobody checked.
    """
    global _tracer, _with_content
    provider = TracerProvider(resource=Resource.create(dict(resource or {})))
    provider.add_span_processor(BatchSpanProcessor(exporter))
    _tracer, _with_content = provider.get_tracer("synthkb"), content
    return provider


def stop() -> None:
    global _tracer, _with_content
    _tracer, _with_content = _off, False


def start_from_env(service: str) -> TracerProvider | None:
    """Send to Langfuse, without content, if its settings are there."""
    key = os.environ.get("LANGFUSE_SECRET_KEY")
    project = os.environ.get("LANGFUSE_PROJECT_ID")
    if not key and not project:
        return None
    if not key or not project:
        logger.warning(
            "nothing is sent to Langfuse: it needs both LANGFUSE_SECRET_KEY and"
            " LANGFUSE_PROJECT_ID"
        )
        return None
    url = (os.environ.get("LANGFUSE_BASE_URL") or LANGFUSE_URL).rstrip("/")
    exporter = OTLPSpanExporter(
        endpoint=f"{url}/api/public/otel/v1/traces",
        headers={
            "Authorization": f"Bearer {key}",
            "langfuse-project-id": project,
            "x-langfuse-ingestion-version": "4",
        },
        timeout=EXPORT_SECONDS,
    )
    return send_to(exporter, resource={"service.name": f"synthkb-{service}"})


class Step:
    def __init__(self, span: Span) -> None:
        self._span = span

    @property
    def trace_id(self) -> str:
        return trace.format_trace_id(self._span.get_span_context().trace_id)

    def note(self, **facts: str | int | float | bool | None) -> None:
        """Numbers and our own labels, never what a person, manual or model wrote."""
        for name, value in facts.items():
            if value is not None:
                self._span.set_attribute(f"langfuse.observation.metadata.{name}", value)

    def write_input(self, value: Any) -> None:
        text(self._span, "input", value)

    def write_output(self, value: Any) -> None:
        text(self._span, "output", value)

    def fail(self, exc: BaseException) -> None:
        """Only the type: a message can quote a question or a manual."""
        self._span.set_status(Status(StatusCode.ERROR, type(exc).__name__))
        text(self._span, "output", repr(exc))


def text(span: Span, name: Literal["input", "output"], value: Any) -> None:
    if not _with_content:
        return
    plain = isinstance(value, str)
    span.set_attribute(
        f"{name}.value", value if plain else json.dumps(value, ensure_ascii=False)
    )
    span.set_attribute(
        f"{name}.mime_type", "text/plain" if plain else "application/json"
    )


@contextmanager
def step(name: str, kind: Kind = "CHAIN") -> Iterator[Step]:
    """Steps inside this one belong to it."""
    attributes = {
        "openinference.span.kind": kind,
        "langfuse.observation.type": KINDS[kind],
    }
    # Set by Railway.
    if release := os.environ.get("RAILWAY_GIT_COMMIT_SHA"):
        attributes["langfuse.release"] = release
    with _tracer.start_as_current_span(
        name,
        attributes=attributes,
        # OpenTelemetry would send the message and the stack.
        record_exception=False,
        set_status_on_exception=False,
    ) as span:
        current = Step(span)
        try:
            yield current
        except Exception as exc:
            current.fail(exc)
            raise


@contextmanager
def model_call(name: str, messages: Any) -> Iterator[Step]:
    """One paid call. Whoever reads the reply calls `replied`."""
    with step(name, "LLM") as current:
        current.write_input(messages)
        yield current


def replied(model: str | None, usage: Mapping[str, Any] | None, answer: Any) -> None:
    """Add what came back to the current model call."""
    span = trace.get_current_span()
    usage = usage or {}
    facts = {
        "llm.model_name": model,
        "llm.token_count.prompt": usage.get("prompt_tokens"),
        "llm.token_count.completion": usage.get("completion_tokens"),
        "llm.token_count.total": usage.get("total_tokens"),
        # In US dollars. Each of the two has its own name for it.
        "llm.cost.total": usage.get("cost"),
        "gen_ai.usage.cost": usage.get("cost"),
    }
    for name, value in facts.items():
        if value is not None:
            span.set_attribute(name, value)
    text(span, "output", answer)
