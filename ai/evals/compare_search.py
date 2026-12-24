"""Compare ways to find the right page: keyword, BM25, vector, hybrid, and reranked.

    docker compose exec postgres createdb -U synthkb search_evals
    export DATABASE_URL=postgresql://synthkb:synthkb@localhost:5432/search_evals
    uv run alembic upgrade head
    uv run --env-file ../.env python evals/compare_search.py --candidates 100

This sends manual text to Voyage. It loads every PDF in manuals/ the first time,
so it only accepts a database called "search_evals". In search_questions.json,
`pages` lists every page of the manual that answers the question.

The app has no BM25, so it is computed here in memory, from the same words as
keyword search. Its times leave out building that index and say nothing about how
fast it would be in a database.
"""

import argparse
import csv
import json
import math
import os
import time
from collections import Counter, defaultdict
from hashlib import sha256
from pathlib import Path
from statistics import median

import httpx
from sqlalchemy import func, select, true
from sqlalchemy.orm import Session

from synthkb.answers import mentioned_items
from synthkb.chunk import chunk_pages
from synthkb.database import get_engine
from synthkb.embed import embedders_from_env
from synthkb.jobs import fill_embeddings
from synthkb.models import Chunk, Document, Item
from synthkb.parse import parse_pdf
from synthkb.rerank import rerank_text, voyage_rerank
from synthkb.search import ENGLISH, WEIGHT_B, published_chunks, search_chunks

HERE = Path(__file__).resolve().parent
MANUALS = HERE.parents[1] / "manuals"
QUESTIONS = json.loads((HERE / "search_questions.json").read_text())
RERANKERS = ("rerank-3-lite", "rerank-3")
METHODS = (
    "keyword",
    "bm25",
    "vector",
    "hybrid",
    *(f"hybrid + {name}" for name in RERANKERS),
)
# The usual constants: how soon repeating a word stops helping, and how much long
# chunks are held back.
BM25_K1 = 1.2
BM25_B = 0.75


def load_manuals(session: Session) -> dict[str, Document]:
    items: dict[tuple[str, str], Item] = {}
    with (MANUALS / "sources.csv").open() as file:
        for row in csv.DictReader(file):
            path = MANUALS / row["file"]
            if not row["file"] or not path.exists():
                continue
            digest = sha256(path.read_bytes()).hexdigest()
            if session.scalar(select(Document.id).where(Document.sha256 == digest)):
                continue
            key = (row["manufacturer"], row["product"])
            if key not in items:
                kind = "synth" if row["category"] == "synths" else "module"
                items[key] = Item(maker=key[0], name=key[1], kind=kind)
            session.add(
                Document(
                    item=items[key],
                    file_name=path.stem,
                    sha256=digest,
                    status="published",
                    uploaded_by="evals",
                    chunks=[
                        Chunk(position=position, page=part.page, text=part.text)
                        for position, part in enumerate(
                            chunk_pages(parse_pdf(path.read_bytes()))
                        )
                    ],
                )
            )
            session.flush()
            print(f"loaded {path.stem}")
    session.commit()
    return {
        document.file_name: document for document in session.scalars(select(Document))
    }


def nearest(session: Session, vector: list[float], item_id: int | None, limit: int):
    """Vector search alone, which the app never does."""
    return session.execute(
        published_chunks(
            Chunk.document_id,
            Chunk.page,
            Chunk.text,
            Item.maker,
            Item.name,
            item_id=item_id,
        )
        .join(Item, Item.id == Document.item_id)
        .order_by(Chunk.embedding.cosine_distance(vector))
        .limit(limit)
    ).all()


class BM25:
    """BM25 over what keyword search reads, so that only the ranking differs.

    As in `text_rank`, a chunk also contains its item's name, but the name alone is
    not a match. How rare a word is always counts for the whole library, as it would
    in a database index.
    """

    def __init__(self, session: Session) -> None:
        names = func.concat_ws(
            " ", Item.maker, Item.name, func.array_to_string(Item.aliases, " ")
        )
        named = func.setweight(func.to_tsvector(ENGLISH, names), WEIGHT_B)
        words = func.unnest(named.concat(Chunk.search_vector)).table_valued(
            "lexeme", "positions", "weights"
        )
        rows = session.execute(
            published_chunks(
                Chunk.id,
                Chunk.document_id,
                Chunk.page,
                Document.item_id,
                words.c.lexeme,
                func.cardinality(words.c.positions),
                # The name has weight B, the chunk's own words have D.
                func.array_position(words.c.weights, "D").is_not(None),
            )
            .join(Item, Item.id == Document.item_id)
            .join(words, true())
        )
        self._chunks: dict[int, tuple[int, int, int]] = {}
        self._lengths: Counter[int] = Counter()
        # For each word, the chunks that have it: how often, and if in their own text.
        self._postings: dict[str, dict[int, tuple[int, bool]]] = defaultdict(dict)
        for chunk_id, document_id, page, item_id, word, count, own in rows:
            self._chunks[chunk_id] = (document_id, page, item_id)
            self._lengths[chunk_id] += count
            self._postings[word][chunk_id] = (count, own)

    def search(
        self, session: Session, question: str, item_id: int | None, limit: int
    ) -> list[tuple[int, int]]:
        """The document and page of the best chunks, best first."""
        words = session.scalar(
            select(func.tsvector_to_array(func.to_tsvector(ENGLISH, question)))
        )
        total = len(self._chunks)
        average = self._lengths.total() / total
        scores: dict[int, float] = defaultdict(float)
        matches: set[int] = set()
        for word in words:
            postings = self._postings.get(word, {})
            rarity = math.log(1 + (total - len(postings) + 0.5) / (len(postings) + 0.5))
            for chunk_id, (count, own) in postings.items():
                if item_id is not None and self._chunks[chunk_id][2] != item_id:
                    continue
                length = 1 - BM25_B + BM25_B * self._lengths[chunk_id] / average
                scores[chunk_id] += (
                    rarity * count * (BM25_K1 + 1) / (count + BM25_K1 * length)
                )
                if own:
                    matches.add(chunk_id)
        best = sorted(matches, key=lambda chunk_id: (-scores[chunk_id], chunk_id))
        return [self._chunks[chunk_id][:2] for chunk_id in best[:limit]]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--details", action="store_true", help="rank per question")
    parser.add_argument(
        "--candidates",
        type=int,
        default=30,
        help="how many hybrid results the reranker reads; its best 5 count",
    )
    args = parser.parse_args()
    engine = get_engine()
    if engine.url.database != "search_evals":
        parser.error("DATABASE_URL must name a database called search_evals")
    embedders = embedders_from_env()
    with Session(engine) as session:
        load_manuals(session)
    for _ in fill_embeddings(engine, {"embedding": embedders["embedding"]}):
        pass

    client, key = httpx.Client(), os.environ["VOYAGE_API_KEY"]
    ranks: dict = defaultdict(dict)
    seconds: dict = defaultdict(list)
    tokens: dict = defaultdict(list)
    named = 0
    with Session(engine) as session:
        missing = session.scalar(
            select(Chunk.id).where(Chunk.embedding.is_(None)).limit(1)
        )
        if missing:
            parser.error("some chunks have no vector; run it again")
        documents = load_manuals(session)
        bm25 = BM25(session)
        embedders["embedding"].embed_query("open the connection")
        for number, row in enumerate(QUESTIONS):
            question, document = row["question"], documents[row["manual"]]
            items = mentioned_items(session, question).item_ids
            named += document.item_id in items

            def rank(pages) -> int | None:
                """Where the first right page is, counted from 1."""
                return next(
                    (
                        place
                        for place, (document_id, page) in enumerate(pages, start=1)
                        if document_id == document.id and page in row["pages"]
                    ),
                    None,
                )

            start = time.monotonic()
            vector = embedders["embedding"].embed_query(question)
            embedding_time = time.monotonic() - start
            for scope, item_id in (("library", None), ("manual", document.item_id)):

                def record(method, pages, took):
                    ranks[scope, method][number] = rank(pages)
                    seconds[scope, method].append(took)

                start = time.monotonic()
                rows = search_chunks(
                    session, question, None, item_id=item_id, limit=args.candidates
                )
                took = time.monotonic() - start
                record("keyword", [(r.document_id, r.page) for r in rows], took)

                start = time.monotonic()
                pages = bm25.search(session, question, item_id, args.candidates)
                record("bm25", pages, time.monotonic() - start)

                start = time.monotonic()
                rows = nearest(session, vector, item_id, args.candidates)
                took = time.monotonic() - start + embedding_time
                record("vector", [(r.document_id, r.page) for r in rows], took)

                start = time.monotonic()
                rows = search_chunks(
                    session,
                    question,
                    ("embedding", vector),
                    item_id=item_id,
                    limit=args.candidates,
                )
                hybrid = time.monotonic() - start + embedding_time
                pages = [(r.document_id, r.page) for r in rows]
                record("hybrid", pages, hybrid)

                # Keyword search sees the item's name too, so this is fair.
                texts = [
                    rerank_text(f"{row.item.maker} {row.item.name}", row.text)
                    for row in rows
                ]
                for model in RERANKERS:
                    start = time.monotonic()
                    order, used = voyage_rerank(client, key, model, question, texts)
                    took = time.monotonic() - start + hybrid
                    record(f"hybrid + {model}", [pages[i] for i in order], took)
                    tokens[model].append(used)

    total = len(QUESTIONS)
    types = list(dict.fromkeys(row["type"] for row in QUESTIONS))
    for scope in ("library", "manual"):
        where = "the whole library" if scope == "library" else "the right manual only"
        print(f"\nSearching {where}: right page in the top 5\n")
        print(f"| Method | Top 5 | Top 1 | {' | '.join(types)} | Median | Slowest |")
        print("|---" * (5 + len(types)) + "|")
        for method in METHODS:
            found = ranks[scope, method]
            top = {n for n, place in found.items() if place and place <= 5}
            first = sum(place == 1 for place in found.values())
            groups = [
                [n for n, row in enumerate(QUESTIONS) if row["type"] == kind]
                for kind in types
            ]
            cells = [f"{len(top & set(group))}/{len(group)}" for group in groups]
            times = seconds[scope, method]
            print(
                f"| {method} | {len(top)}/{total} | {first}/{total} |"
                f" {' | '.join(cells)} | {median(times) * 1000:.0f} ms |"
                f" {max(times) * 1000:.0f} ms |"
            )
    print(f"\nThe item was recognised by name in {named}/{total} questions.")
    for model, used in tokens.items():
        print(f"{model}: {sum(used) / len(used):.0f} tokens per question")
    if args.details:
        for scope in ("library", "manual"):
            print(f"\n{scope}: rank of the first right page, {', '.join(METHODS)}")
            for number, row in enumerate(QUESTIONS):
                places = [ranks[scope, method][number] or "-" for method in METHODS]
                print(
                    f"  {'  '.join(f'{place:>2}' for place in places)}  {row['question']}"
                )


if __name__ == "__main__":
    main()
