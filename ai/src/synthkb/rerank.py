"""Put search results in a better order with Voyage's reranker.

It reads the question next to each passage, so it finds "weight" for "heavy".
It can only reorder what search found, and answers work without it.
"""

import os
from collections.abc import Callable
from functools import lru_cache

import httpx

VOYAGE_URL = "https://api.voyageai.com/v1/rerank"
VOYAGE_MODEL = "rerank-3-lite"
# Someone is waiting. Searching 100 passages took up to 1.1 seconds in total.
TIMEOUT_SECONDS = 3

# The positions of the texts, best first.
Reranker = Callable[[str, list[str]], list[int]]


def voyage_rerank(
    client: httpx.Client, api_key: str, model: str, question: str, texts: list[str]
) -> tuple[list[int], int]:
    """The positions of the texts, best first, and the tokens that were used."""
    response = client.post(
        VOYAGE_URL,
        headers={"Authorization": f"Bearer {api_key}"},
        timeout=TIMEOUT_SECONDS,
        json={"model": model, "query": question, "documents": texts},
    )
    response.raise_for_status()
    body = response.json()
    order = [row["index"] for row in body["data"]]
    if sorted(order) != list(range(len(texts))):
        raise RuntimeError("Voyage did not rank every text once")
    return order, body["usage"]["total_tokens"]


def voyage_reranker(client: httpx.Client, api_key: str) -> Reranker:
    def rerank(question: str, texts: list[str]) -> list[int]:
        return voyage_rerank(client, api_key, VOYAGE_MODEL, question, texts)[0]

    return rerank


@lru_cache
def reranker_from_env() -> Reranker:
    api_key = os.environ.get("VOYAGE_API_KEY")
    if not api_key:
        raise RuntimeError("VOYAGE_API_KEY is not set")
    return voyage_reranker(httpx.Client(), api_key)


def rerank_text(item: str, text: str) -> str:
    """Pages rarely repeat the product's name, but questions use it."""
    return f"{item} manual\n{text}"
