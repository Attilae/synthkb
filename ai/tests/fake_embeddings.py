"""Voyage and OpenAI without the network. The real clients talk to this."""

import json
import re
from collections.abc import Collection
from zlib import crc32

import httpx

from synthkb.embed import Embedders, OpenAIEmbedder, VoyageEmbedder
from synthkb.models import EMBEDDING_DIMENSIONS
from synthkb.rerank import Reranker, voyage_reranker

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


def fake_reranker(down: Collection[str] = ()) -> Reranker:
    """Prefers texts that share more words with the question."""

    def answer(request: httpx.Request) -> httpx.Response:
        if VOYAGE in down:
            return httpx.Response(503)
        body = json.loads(request.content)
        asked = set(re.findall(r"\w+", body["query"].lower()))
        shared = [
            len(asked & set(re.findall(r"\w+", text.lower())))
            for text in body["documents"]
        ]
        order = sorted(range(len(shared)), key=lambda index: -shared[index])
        rows = [{"index": index, "relevance_score": shared[index]} for index in order]
        return httpx.Response(200, json={"data": rows, "usage": {"total_tokens": 1}})

    client = httpx.Client(transport=httpx.MockTransport(answer))
    return voyage_reranker(client, "fake")
