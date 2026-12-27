"""Our search and reranking as LlamaIndex components.

LlamaIndex has a Postgres store of its own, but it wants its own table. Search here
is one SQL statement that only ever sees published manuals, so it is wrapped instead.
"""

import logging
from collections.abc import Collection

from llama_index.core.postprocessor.types import BaseNodePostprocessor
from llama_index.core.retrievers import BaseRetriever
from llama_index.core.schema import NodeWithScore, QueryBundle, TextNode
from sqlalchemy.orm import Session

from synthkb.chunk import with_item_name
from synthkb.rerank import Reranker
from synthkb.search import SearchResult, search_chunks

logger = logging.getLogger(__name__)


def to_node(result: SearchResult, search: int) -> NodeWithScore:
    return NodeWithScore(
        node=TextNode(
            id_=str(result.chunk_id),
            text=result.text,
            metadata={
                # LlamaIndex drops nodes whose text and metadata are both the same.
                "chunk_id": result.chunk_id,
                "document_id": result.document_id,
                "page": result.page,
                "item_id": result.item.id,
                "item": f"{result.item.maker} {result.item.name}",
                "search": search,
            },
        ),
        score=result.score,
    )


class ManualRetriever(BaseRetriever):
    """Hybrid search over published manuals, or over those of some items."""

    def __init__(
        self,
        session: Session,
        embedding: tuple[str, list[float]] | None,
        *,
        limit: int,
        items: Collection[int] | None = None,
        search: int = 0,
    ) -> None:
        """`search` tells the results of several retrievers apart."""
        super().__init__()
        self._session = session
        self._embedding = embedding
        self._limit = limit
        self._items = items
        self._search = search

    def _retrieve(self, query_bundle: QueryBundle) -> list[NodeWithScore]:
        rows = search_chunks(
            self._session,
            query_bundle.query_str,
            self._embedding,
            items=self._items,
            limit=self._limit,
        )
        return [to_node(row, self._search) for row in rows]


class BestOfEachSearch(BaseNodePostprocessor):
    """Rerank everything in one call, then keep the best nodes of each search.

    If the reranker fails, each search keeps its own order.
    """

    rerank: Reranker
    # How many nodes to keep, by the number of the search.
    keep: list[int]

    def _postprocess_nodes(
        self, nodes: list[NodeWithScore], query_bundle: QueryBundle | None = None
    ) -> list[NodeWithScore]:
        if query_bundle is None:
            raise ValueError("Reranking needs the question")
        places = self._places(query_bundle.query_str, nodes)
        best: list[NodeWithScore] = []
        for search, keep in enumerate(self.keep):
            found = [node for node in nodes if node.metadata["search"] == search]
            if places is not None:
                found.sort(key=lambda node: places[node.node_id])
            best += found[:keep]
        return best

    def _places(
        self, question: str, nodes: list[NodeWithScore]
    ) -> dict[str, int] | None:
        """Each node's place, or None if the reranker failed."""
        unique = list({node.node_id: node for node in nodes}.values())
        if not unique:
            return {}
        texts = [with_item_name(node.metadata["item"], node.text) for node in unique]
        try:
            order = self.rerank(question, texts)
        except Exception as exc:
            logger.warning("could not rerank: %r", exc)
            return None
        return {unique[index].node_id: place for place, index in enumerate(order)}
