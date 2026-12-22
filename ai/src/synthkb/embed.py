"""Embedding providers: Voyage first, OpenAI when Voyage is unavailable.

Vectors from different providers cannot be compared with each other, so each
provider has its own column in `chunks` and a question is only ever compared
with vectors from the provider that embedded it.
"""

import logging
import os
from collections.abc import Mapping
from functools import lru_cache
from typing import Any, Protocol

import httpx

from synthkb.models import EMBEDDING_DIMENSIONS

VOYAGE_URL = "https://api.voyageai.com/v1/embeddings"
VOYAGE_MODEL = "voyage-4"
OPENAI_URL = "https://api.openai.com/v1/embeddings"
OPENAI_MODEL = "text-embedding-3-small"
# Voyage allows 1,000 texts and 320K tokens per request, OpenAI 2,048 texts and
# 300K tokens. At 1,500 characters a chunk, this stays well inside both.
BATCH_SIZE = 128
DOCUMENT_TIMEOUT_SECONDS = 60
# Someone is waiting for a search, so give up on it sooner than on a document.
QUERY_TIMEOUT_SECONDS = 5

logger = logging.getLogger(__name__)


class Embedder(Protocol):
    def embed_documents(self, texts: list[str]) -> list[list[float]]: ...

    def embed_query(self, text: str) -> list[float]: ...


# Keyed by the Chunk column that holds the provider's vectors, preferred first.
Embedders = Mapping[str, Embedder]


def _post(
    client: httpx.Client, url: str, api_key: str, timeout: float, body: dict[str, Any]
) -> list[list[float]]:
    """Both providers answer in the same shape."""
    response = client.post(
        url,
        headers={"Authorization": f"Bearer {api_key}"},
        timeout=timeout,
        json=body,
    )
    response.raise_for_status()
    data = sorted(response.json()["data"], key=lambda row: row["index"])
    if [row["index"] for row in data] != list(range(len(body["input"]))):
        raise RuntimeError("The provider did not return one embedding per text")
    return [row["embedding"] for row in data]


class VoyageEmbedder:
    def __init__(self, client: httpx.Client, api_key: str) -> None:
        self._client = client
        self._api_key = api_key

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        vectors: list[list[float]] = []
        for start in range(0, len(texts), BATCH_SIZE):
            batch = texts[start : start + BATCH_SIZE]
            vectors += self._embed(batch, "document", DOCUMENT_TIMEOUT_SECONDS)
        return vectors

    def embed_query(self, text: str) -> list[float]:
        return self._embed([text], "query", QUERY_TIMEOUT_SECONDS)[0]

    def _embed(
        self, texts: list[str], input_type: str, timeout: float
    ) -> list[list[float]]:
        body = {
            "input": texts,
            "model": VOYAGE_MODEL,
            "input_type": input_type,
            "output_dimension": EMBEDDING_DIMENSIONS,
            "truncation": False,
        }
        return _post(self._client, VOYAGE_URL, self._api_key, timeout, body)


class OpenAIEmbedder:
    """OpenAI embeds questions and documents the same way."""

    def __init__(self, client: httpx.Client, api_key: str) -> None:
        self._client = client
        self._api_key = api_key

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        vectors: list[list[float]] = []
        for start in range(0, len(texts), BATCH_SIZE):
            batch = texts[start : start + BATCH_SIZE]
            vectors += self._embed(batch, DOCUMENT_TIMEOUT_SECONDS)
        return vectors

    def embed_query(self, text: str) -> list[float]:
        return self._embed([text], QUERY_TIMEOUT_SECONDS)[0]

    def _embed(self, texts: list[str], timeout: float) -> list[list[float]]:
        body = {
            "input": texts,
            "model": OPENAI_MODEL,
            "dimensions": EMBEDDING_DIMENSIONS,
        }
        return _post(self._client, OPENAI_URL, self._api_key, timeout, body)


def is_invalid_request(exc: Exception) -> bool:
    """Sending the same texts to this provider again cannot succeed."""
    return isinstance(exc, httpx.HTTPStatusError) and exc.response.status_code == 400


def embed_documents(
    embedders: Embedders, texts: list[str]
) -> dict[str, list[list[float]]]:
    """Vectors from every provider that answered. Raises if none did."""
    vectors: dict[str, list[list[float]]] = {}
    errors: list[Exception] = []
    for column, embedder in embedders.items():
        try:
            vectors[column] = embedder.embed_documents(texts)
        except Exception as exc:
            logger.warning("%s: could not embed a document: %r", column, exc)
            errors.append(exc)
    if not vectors:
        # Prefer an error that a retry may fix over one that it cannot.
        raise min(errors, key=is_invalid_request)
    return vectors


def embed_query(embedders: Embedders, text: str) -> tuple[str, list[float]] | None:
    """The first provider's answer and its column, or None if all failed."""
    for column, embedder in embedders.items():
        try:
            return column, embedder.embed_query(text)
        except Exception as exc:
            logger.warning("%s: could not embed a question: %r", column, exc)
    return None


@lru_cache
def embedders_from_env() -> Embedders:
    voyage_key = os.environ.get("VOYAGE_API_KEY")
    if not voyage_key:
        raise RuntimeError("VOYAGE_API_KEY is not set")
    client = httpx.Client()
    embedders: dict[str, Embedder] = {"embedding": VoyageEmbedder(client, voyage_key)}
    if openai_key := os.environ.get("OPENAI_API_KEY"):
        embedders["openai_embedding"] = OpenAIEmbedder(client, openai_key)
    return embedders
