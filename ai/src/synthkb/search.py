"""Hybrid search over published manuals: full-text and vector, merged by rank."""

from collections.abc import Collection
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, StringConstraints
from sqlalchemy import (
    ColumnElement,
    Select,
    Text,
    cast,
    func,
    literal_column,
    select,
    union_all,
)
from sqlalchemy.dialects.postgresql import TSQUERY
from sqlalchemy.orm import Session, defer

from synthkb.auth import CurrentUser
from synthkb.database import get_session
from synthkb.embed import Embedders, embed_query, embedders_from_env
from synthkb.models import Chunk, Document, DocumentStatus, Item, ItemKind

# How many chunks each kind of search contributes before merging.
CANDIDATES = 50
# Reciprocal rank fusion: the usual constant, which keeps one first place from
# outweighing a chunk that both searches rank well.
RRF_K = 60
ENGLISH = literal_column("'english'::regconfig")
WEIGHT_B = literal_column("'B'::\"char\"")

router = APIRouter()


class SearchItem(BaseModel):
    id: int
    maker: str
    name: str
    kind: ItemKind


class SearchResult(BaseModel):
    chunk_id: int
    document_id: int
    item: SearchItem
    revision: str | None
    source_url: str | None
    page: int
    section: str | None
    text: str
    score: float


class SearchResponse(BaseModel):
    results: list[SearchResult]
    # True when no embedding provider answered and only full-text search ran.
    degraded: bool


def published_chunks(*columns, items: Collection[int] | None = None) -> Select:
    """The only way into chunks for readers. Every search starts from this.

    `items` limits it to the manuals of these.
    """
    query = (
        select(*columns)
        .select_from(Chunk)
        .join(Document, Document.id == Chunk.document_id)
        .where(Document.status == DocumentStatus.PUBLISHED)
    )
    return query if items is None else query.where(Document.item_id.in_(items))


def any_word(question: str) -> ColumnElement:
    """Match chunks with any of the words; ranking favours those with more.

    plainto_tsquery wants every word, which full questions rarely satisfy.
    """
    every_word = cast(func.plainto_tsquery(ENGLISH, question), Text)
    return cast(func.replace(every_word, " & ", " | "), TSQUERY)


def text_rank(words: ColumnElement) -> ColumnElement:
    """Rank a chunk as if it also contained its item's name.

    Manuals rarely repeat the product name on every page, but questions use it.
    ts_rank, unlike ts_rank_cd, favours chunks with more of the different words
    over chunks that repeat one common word.
    """
    names = func.concat_ws(
        " ", Item.maker, Item.name, func.array_to_string(Item.aliases, " ")
    )
    named = func.setweight(func.to_tsvector(ENGLISH, names), WEIGHT_B)
    return func.ts_rank(named.concat(Chunk.search_vector), words)


def search_chunks(
    session: Session,
    question: str,
    embedding: tuple[str, list[float]] | None,
    *,
    items: Collection[int] | None = None,
    limit: int = 10,
) -> list[SearchResult]:
    """`embedding` is the question's vector and the Chunk column to compare it with."""
    # The vector index is filtered after it is read. Without these, a query
    # close to many unpublished chunks could return too few published ones.
    session.execute(
        select(
            func.set_config("hnsw.iterative_scan", "strict_order", True),
            func.set_config("hnsw.ef_search", "100", True),
        )
    )

    words = any_word(question)
    rank = text_rank(words)
    matches = (
        published_chunks(Chunk.id, rank.label("rank"), items=items)
        .join(Item, Item.id == Document.item_id)
        .where(Chunk.search_vector.bool_op("@@")(words))
        .order_by(rank.desc(), Chunk.id)
        .limit(CANDIDATES)
        .cte("text_matches")
    )
    ranked = [
        select(
            matches.c.id,
            func.row_number()
            .over(order_by=(matches.c.rank.desc(), matches.c.id))
            .label("position"),
        )
    ]
    if embedding is not None:
        name, vector = embedding
        column = getattr(Chunk, name)
        distance = column.cosine_distance(vector)
        nearest = (
            published_chunks(Chunk.id, distance.label("distance"), items=items)
            .where(column.is_not(None))
            .order_by(distance)
            .limit(CANDIDATES)
            .cte("vector_matches")
        )
        ranked.append(
            select(
                nearest.c.id,
                func.row_number()
                .over(order_by=(nearest.c.distance, nearest.c.id))
                .label("position"),
            )
        )
    candidates = union_all(*ranked).subquery()
    score = func.sum(1.0 / (RRF_K + candidates.c.position))
    fused = (
        select(candidates.c.id, score.label("score"))
        .group_by(candidates.c.id)
        .subquery()
    )
    rows = session.execute(
        published_chunks(Chunk, Document, Item, fused.c.score, items=items)
        .join(Item, Item.id == Document.item_id)
        .join(fused, fused.c.id == Chunk.id)
        .options(
            defer(Chunk.embedding),
            defer(Chunk.openai_embedding),
            defer(Chunk.search_vector),
        )
        .order_by(fused.c.score.desc(), Chunk.id)
        .limit(limit)
    )
    return [
        SearchResult(
            chunk_id=chunk.id,
            document_id=document.id,
            item=SearchItem(
                id=item.id, maker=item.maker, name=item.name, kind=item.kind
            ),
            revision=document.revision,
            source_url=document.source_url,
            page=chunk.page,
            section=chunk.section,
            text=chunk.text,
            score=float(score),
        )
        for chunk, document, item, score in rows
    ]


@router.get("/search")
def search(
    user: CurrentUser,
    session: Annotated[Session, Depends(get_session)],
    embedders: Annotated[Embedders, Depends(embedders_from_env)],
    # Postgres text cannot hold NUL characters.
    q: Annotated[
        str,
        StringConstraints(
            strip_whitespace=True, min_length=1, max_length=500, pattern=r"^[^\x00]+$"
        ),
    ],
    item_id: int | None = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 10,
) -> SearchResponse:
    embedding = embed_query(embedders, q)
    items = None if item_id is None else [item_id]
    return SearchResponse(
        results=search_chunks(session, q, embedding, items=items, limit=limit),
        degraded=embedding is None,
    )
