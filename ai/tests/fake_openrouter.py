"""OpenRouter without the network. The real extractor talks to this."""

import json
import re

import httpx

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
        return httpx.Response(200, json={"model": "fake", "choices": [choice]})

    client = httpx.AsyncClient(transport=httpx.MockTransport(answer))
    return OpenRouterExtractor(client, "fake", ["fake"])
