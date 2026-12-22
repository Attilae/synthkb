"""Voyage and OpenAI without the network. The real clients talk to this."""

import json
import re
from collections.abc import Collection
from zlib import crc32

import httpx

from synthkb.embed import Embedders, OpenAIEmbedder, VoyageEmbedder
from synthkb.models import EMBEDDING_DIMENSIONS

VOYAGE = "api.voyageai.com"
OPENAI = "api.openai.com"


def vector(host: str, text: str) -> list[float]:
    """Texts that share words are close. The two hosts' vectors do not match."""
    values = [0.0] * EMBEDDING_DIMENSIONS
    for word in re.findall(r"\w+", text.lower()):
        values[crc32(f"{host} {word}".encode()) % EMBEDDING_DIMENSIONS] += 1
    return values


def fake_embedders(down: Collection[str] = ()) -> Embedders:
    """Hosts in `down` answer 503. It is read on every request."""

    def answer(request: httpx.Request) -> httpx.Response:
        host = request.url.host
        if host in down:
            return httpx.Response(503)
        texts = json.loads(request.content)["input"]
        rows = [
            {"index": index, "embedding": vector(host, text)}
            for index, text in enumerate(texts)
        ]
        return httpx.Response(200, json={"data": rows})

    client = httpx.Client(transport=httpx.MockTransport(answer))
    return {
        "embedding": VoyageEmbedder(client, "fake"),
        "openai_embedding": OpenAIEmbedder(client, "fake"),
    }
