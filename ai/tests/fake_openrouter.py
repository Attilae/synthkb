"""OpenRouter without the network. The real extractor talks to this."""

import json
import re

import httpx

from synthkb.answers import Writer, openrouter_writer
from synthkb.details import DetailsReader, ManualDetails, openrouter_reader
from synthkb.openrouter import OpenRouterExtractor

FIELDS = {"hp": r"(\d+) ?HP", "current_plus_12v_ma": r"(\d+) ?mA"}


def fake_extractor() -> OpenRouterExtractor:
    """Reads a width and a current by pattern, and refuses "unreadable" text."""

    def answer(request: httpx.Request) -> httpx.Response:
        text = json.loads(request.content)["messages"][1]["content"]
        if "unreadable" in text:
            return httpx.Response(400)
        specs = {}
        for page, body in re.findall(r'<page number="(\d+)">(.*?)</page>', text, re.S):
            for field, pattern in FIELDS.items():
                if found := re.search(pattern, body):
                    specs[field] = {"value": int(found[1]), "page": int(page)}
        choice = {"finish_reason": "stop", "message": {"content": json.dumps(specs)}}
        return httpx.Response(
            200, json={"model": "fake", "choices": [choice], "usage": {"cost": 0.0001}}
        )

    client = httpx.AsyncClient(transport=httpx.MockTransport(answer))
    return OpenRouterExtractor(client, "fake", ["fake"])


def fake_writer() -> Writer:
    """Quotes the first source with a long word of the question, or finds nothing."""

    def answer(request: httpx.Request) -> httpx.Response:
        text = json.loads(request.content)["messages"][1]["content"]
        text, question = text.rsplit("Question: ", 1)
        draft = {"evidence": "absent", "title": "", "points": []}
        for number, body in re.findall(
            r'<source number="(\d+)".*?>\n(.*?)\n</source>', text, re.S
        ):
            if any(word in body for word in re.findall(r"\w{8,}", question)):
                point = {
                    "text": "The manual describes it",
                    "citations": [{"source": int(number), "quote": body[:80]}],
                }
                draft = {"evidence": "stated", "title": "Here it is", "points": [point]}
                break
        # LlamaIndex refuses a message without a role.
        message = {"role": "assistant", "content": json.dumps(draft)}
        choice = {"finish_reason": "stop", "message": message}
        return httpx.Response(
            200, json={"model": "fake", "choices": [choice], "usage": {"cost": 0.0001}}
        )

    client = httpx.Client(transport=httpx.MockTransport(answer))
    return openrouter_writer(client, "fake", ["fake"])


def fake_details_reader() -> DetailsReader:
    """Reads "Field: value;" by pattern, and refuses "unreadable" text."""

    def answer(request: httpx.Request) -> httpx.Response:
        text = json.loads(request.content)["messages"][1]["content"]
        if "unreadable" in text:
            return httpx.Response(400)
        found = {
            name: re.search(rf"{name}: (.*?);", text)
            for name in ManualDetails.model_fields
        }
        details = {name: match and match[1] for name, match in found.items()}
        if details["functions"]:
            details["functions"] = details["functions"].split(", ")
        choice = {"finish_reason": "stop", "message": {"content": json.dumps(details)}}
        return httpx.Response(
            200, json={"model": "fake", "choices": [choice], "usage": {"cost": 0.0001}}
        )

    client = httpx.Client(transport=httpx.MockTransport(answer))
    return openrouter_reader(client, "fake", ["fake"])
