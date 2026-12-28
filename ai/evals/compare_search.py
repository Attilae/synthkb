"""Compare ways to find the right page: keyword, BM25, vector, hybrid, and reranked.

    docker compose exec postgres createdb -U synthkb search_evals
    export DATABASE_URL=postgresql://synthkb:synthkb@localhost:5432/search_evals
    uv run alembic upgrade head
    uv run --env-file ../.env python evals/compare_search.py --candidates 100

This sends manual text to Voyage. It loads every PDF in manuals/ the first time,
so it only accepts a database whose name starts with "search_evals". To compare two
ways of preparing the text, load each into a database of its own. In search_questions.json,
`pages` lists every page of the manual that answers the question.

"keyword" is the app's ts_rank. The app does not use BM25: it is computed here in
memory, so compare its places but not its times with those of the other methods.

"Top 15" is about what an answer reads. MRR is the mean of 1 / the place of the
first right page, and 0 if it is not among the candidates. The question types count
the top 5.
"""

import argparse
import csv
import json
import os
import time
from collections import Counter, defaultdict
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from math import log
from pathlib import Path
from statistics import median

import httpx
from sqlalchemy import func, select, true
from sqlalchemy.orm import Session

from recording import Experiment, Run, recorder
from synthkb.answers import mentioned_items
from synthkb.chunk import chunk_pages, with_item_name
from synthkb.database import get_engine
from synthkb.embed import embedders_from_env
from synthkb.jobs import fill_embeddings
from synthkb.models import Chunk, Document, Item
from synthkb.parse import parse_pdf
from synthkb.rerank import voyage_rerank
from synthkb.search import (
    CANDIDATES,
    ENGLISH,
    RRF_K,
    published_chunks,
    search_chunks,
)

HERE = Path(__file__).resolve().parent
MANUALS = HERE.parents[1] / "manuals"
QUESTIONS = json.loads((HERE / "search_questions.json").read_text())
RERANKERS = ("rerank-3-lite", "rerank-3")
METHODS = (
    "keyword",
    "bm25",
    "vector",
    "hybrid",
    "hybrid with bm25",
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


class BM25:
    """BM25 over the same words as the app's keyword search, item names included.

    How rare a word is always counts over the whole library, as in a real index.
    """

    def __init__(self, session: Session) -> None:
        names = func.concat_ws(
            " ", Item.maker, Item.name, func.array_to_string(Item.aliases, " ")
        )
        words = func.to_tsvector(ENGLISH, names).concat(Chunk.search_vector)
        word = (
            func.unnest(words)
            .table_valued("lexeme", "positions", "weights")
            .render_derived()
            .lateral()
        )
        rows = session.execute(
            published_chunks(
                Chunk.id,
                Chunk.document_id,
                Chunk.page,
                Document.item_id,
                word.c.lexeme,
                func.cardinality(word.c.positions),
            )
            .join(Item, Item.id == Document.item_id)
            .join(word, true())
        )
        self.pages: dict[int, tuple[int, int]] = {}
        self._items: dict[int, int] = {}
        self._lengths: Counter[int] = Counter()
        self._counts: dict[str, dict[int, int]] = defaultdict(dict)
        for chunk_id, document_id, page, item_id, lexeme, count in rows:
            self.pages[chunk_id] = (document_id, page)
            self._items[chunk_id] = item_id
            self._lengths[chunk_id] += count
            self._counts[lexeme][chunk_id] = count
        self._average = self._lengths.total() / len(self._lengths)

    def search(
        self, session: Session, question: str, items: list[int] | None, limit: int
    ) -> list[int]:
        """The ids of the best chunks, best first."""
        lexemes = session.scalar(
            select(func.tsvector_to_array(func.to_tsvector(ENGLISH, question)))
        )
        scores: dict[int, float] = defaultdict(float)
        for lexeme in lexemes:
            counts = self._counts.get(lexeme, {})
            rarity = log(
                1 + (len(self._lengths) - len(counts) + 0.5) / (len(counts) + 0.5)
            )
            for chunk_id, count in counts.items():
                if items is not None and self._items[chunk_id] not in items:
                    continue
                length = self._lengths[chunk_id] / self._average
                held_back = BM25_K1 * (1 - BM25_B + BM25_B * length)
                scores[chunk_id] += rarity * count * (BM25_K1 + 1) / (count + held_back)
        return sorted(scores, key=lambda chunk_id: (-scores[chunk_id], chunk_id))[
            :limit
        ]


def fuse(*rankings: list[int]) -> list[int]:
    """Merge rankings of chunk ids the way search_chunks does in SQL."""
    scores: dict[int, float] = defaultdict(float)
    for ranking in rankings:
        for place, chunk_id in enumerate(ranking[:CANDIDATES], start=1):
            scores[chunk_id] += 1 / (RRF_K + place)
    return sorted(scores, key=lambda chunk_id: (-scores[chunk_id], chunk_id))


def nearest(session: Session, vector: list[float], items: list[int] | None, limit: int):
    """Vector search alone, which the app never does."""
    return session.execute(
        published_chunks(
            Chunk.id,
            Chunk.document_id,
            Chunk.page,
            Chunk.text,
            Item.maker,
            Item.name,
            items=items,
        )
        .join(Item, Item.id == Document.item_id)
        .order_by(Chunk.embedding.cosine_distance(vector))
        .limit(limit)
    ).all()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--details", action="store_true", help="rank per question")
    parser.add_argument(
        "--candidates",
        type=int,
        default=30,
        help="how many results of each method count, and the reranker reads",
    )
    args = parser.parse_args()
    engine = get_engine()
    if not (engine.url.database or "").startswith("search_evals"):
        parser.error("the name of the database must start with search_evals")
    record_runs = recorder()
    embedders = embedders_from_env()
    with Session(engine) as session:
        load_manuals(session)
    for _ in fill_embeddings(engine, {"embedding": embedders["embedding"]}):
        pass

    client, key = httpx.Client(), os.environ["VOYAGE_API_KEY"]
    ranks: dict = defaultdict(dict)
    best: dict = defaultdict(dict)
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
        names = {document.id: name for name, document in documents.items()}
        bm25 = BM25(session)
        # Merging needs this many, even if fewer count for the methods alone.
        most = max(CANDIDATES, args.candidates)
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
            for scope, items in (("library", None), ("manual", [document.item_id])):

                def record(method, pages, took):
                    ranks[scope, method][number] = rank(pages)
                    seconds[scope, method].append(took)
                    best[scope, method][number] = [
                        f"{names[document_id]}, page {page}"
                        for document_id, page in pages[:5]
                    ]

                start = time.monotonic()
                rows = search_chunks(
                    session, question, None, items=items, limit=args.candidates
                )
                took = time.monotonic() - start
                record("keyword", [(r.document_id, r.page) for r in rows], took)

                start = time.monotonic()
                by_words = bm25.search(session, question, items, most)
                bm25_time = time.monotonic() - start
                pages = [bm25.pages[chunk_id] for chunk_id in by_words]
                record("bm25", pages[: args.candidates], bm25_time)

                start = time.monotonic()
                rows = nearest(session, vector, items, most)
                took = time.monotonic() - start + embedding_time
                pages = [(r.document_id, r.page) for r in rows]
                record("vector", pages[: args.candidates], took)

                merged = fuse(by_words, [r.id for r in rows])[: args.candidates]
                pages = [bm25.pages[chunk_id] for chunk_id in merged]
                record("hybrid with bm25", pages, bm25_time + took)

                start = time.monotonic()
                rows = search_chunks(
                    session,
                    question,
                    ("embedding", vector),
                    items=items,
                    limit=args.candidates,
                )
                hybrid = time.monotonic() - start + embedding_time
                pages = [(r.document_id, r.page) for r in rows]
                record("hybrid", pages, hybrid)

                # Keyword search sees the item's name too, so this is fair.
                texts = [
                    with_item_name(f"{row.item.maker} {row.item.name}", row.text)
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
        print(f"\nSearching {where}: places of the right page\n")
        print(
            f"| Method | Top 15 | Top 5 | Top 1 | MRR | {' | '.join(types)} |"
            " Median | Slowest |"
        )
        print("|---" * (7 + len(types)) + "|")
        for method in METHODS:
            found = ranks[scope, method]
            top = {n for n, place in found.items() if place and place <= 5}
            top_15 = sum(place is not None and place <= 15 for place in found.values())
            first = sum(place == 1 for place in found.values())
            mrr = sum(1 / place for place in found.values() if place) / total
            groups = [
                [n for n, row in enumerate(QUESTIONS) if row["type"] == kind]
                for kind in types
            ]
            cells = [f"{len(top & set(group))}/{len(group)}" for group in groups]
            times = seconds[scope, method]
            print(
                f"| {method} | {top_15}/{total} | {len(top)}/{total} | {first}/{total} |"
                f" {mrr:.2f} |"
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
    if record_runs:
        experiments = [
            Experiment(
                method,
                {"candidates": args.candidates},
                [
                    saved_run(number, method, ranks, best, seconds)
                    for number in range(total)
                ],
            )
            for method in METHODS
        ]
        record_runs.save("search", QUESTIONS, experiments)


def saved_run(number: int, method: str, ranks: dict, best: dict, seconds: dict) -> Run:
    now = datetime.now(UTC)
    scores = {}
    for scope in ("library", "manual"):
        place = ranks[scope, method][number]
        why = f"place {place}" if place else "not found"
        scores[f"{scope}: 1 / place"] = (1 / place if place else 0.0, why)
        for top in (1, 5, 15):
            scores[f"{scope}: top {top}"] = (float(bool(place and place <= top)), why)
    return Run(
        question=QUESTIONS[number]["question"],
        output={scope: best[scope, method][number] for scope in ("library", "manual")},
        start=now - timedelta(seconds=seconds["library", method][number]),
        end=now,
        scores=scores,
    )


if __name__ == "__main__":
    main()
