import os
from functools import lru_cache
from typing import Protocol

import httpx

from synthkb.models import EMBEDDING_DIMENSIONS

VOYAGE_URL = "https://api.voyageai.com/v1/embeddings"
VOYAGE_MODEL = "voyage-4"
# Voyage allows 1,000 texts and 320K tokens per request for this model.
BATCH_SIZE = 128
# Someone is waiting for a search, so give up on it sooner than on a document.
QUERY_TIMEOUT_SECONDS = 5


class Embedder(Protocol):
    def embed_documents(self, texts: list[str]) -> list[list[float]]: ...


class QueryEmbedder(Protocol):
    def embed_query(self, text: str) -> list[float]: ...


class VoyageEmbedder:
    def __init__(self, client: httpx.Client, api_key: str) -> None:
        self._client = client
        self._headers = {"Authorization": f"Bearer {api_key}"}

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        vectors: list[list[float]] = []
        for start in range(0, len(texts), BATCH_SIZE):
            vectors.extend(self._embed(texts[start : start + BATCH_SIZE], "document", 60))
        return vectors

    def embed_query(self, text: str) -> list[float]:
        return self._embed([text], "query", QUERY_TIMEOUT_SECONDS)[0]

    def _embed(
        self, texts: list[str], input_type: str, timeout: float
    ) -> list[list[float]]:
        response = self._client.post(
            VOYAGE_URL,
            headers=self._headers,
            timeout=timeout,
            json={
                "input": texts,
                "model": VOYAGE_MODEL,
                "input_type": input_type,
                "output_dimension": EMBEDDING_DIMENSIONS,
                "truncation": False,
            },
        )
        response.raise_for_status()
        data = sorted(response.json()["data"], key=lambda row: row["index"])
        if [row["index"] for row in data] != list(range(len(texts))):
            raise RuntimeError("Voyage did not return one embedding per text")
        return [row["embedding"] for row in data]


@lru_cache
def voyage_from_env() -> VoyageEmbedder:
    api_key = os.environ.get("VOYAGE_API_KEY")
    if not api_key:
        raise RuntimeError("VOYAGE_API_KEY is not set")
    return VoyageEmbedder(httpx.Client(), api_key)
