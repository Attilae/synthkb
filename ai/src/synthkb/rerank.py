"""Put search results in a better order with Voyage's reranker.

It reads the question next to each passage, so it finds "weight" for "heavy".
It can only reorder what search found, and answers work without it.
"""

import logging
import os
from collections.abc import Callable
from functools import lru_cache

import httpx

from synthkb.search import SearchResult

VOYAGE_URL = "https://api.voyageai.com/v1/rerank"
VOYAGE_MODEL = "rerank-3-lite"
# Someone is waiting. Searching 100 passages took up to 1.1 seconds in total.
TIMEOUT_SECONDS = 3

logger = logging.getLogger(__name__)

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


def rerank_text(result: SearchResult) -> str:
    """Pages rarely repeat the product's name, but questions use it."""
    return f"{result.item.maker} {result.item.name} manual\n{result.text}"


def best_first(
    rerank: Reranker, question: str, results: list[SearchResult]
) -> dict[int, int] | None:
    """Each chunk's place, or None if the reranker failed."""
    chunks = list({result.chunk_id: result for result in results}.values())
    if not chunks:
        return {}
    try:
        order = rerank(question, [rerank_text(chunk) for chunk in chunks])
    except Exception as exc:
        logger.warning("could not rerank: %r", exc)
        return None
    return {chunks[index].chunk_id: place for place, index in enumerate(order)}
