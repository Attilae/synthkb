"""Compare models at answering questions about the week 1 manuals.

    createdb evals && DATABASE_URL=.../evals uv run alembic upgrade head
    DATABASE_URL=.../evals uv run --env-file ../.env \\
        python evals/compare_answers.py MODEL [MODEL ...]

This sends manual text to Voyage and OpenRouter and costs money. It fills the
database itself, so it only accepts one called "evals". In questions.json,
`pages` lists every page that answers the question and is left out when the fact
is repeated all over the manual; `expect` is a pattern the answer must match.
"""

import argparse
import json
import os
import re
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from pathlib import Path

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from recording import Experiment, Run, recorder
from synthkb import tracing
from synthkb.answers import (
    PROMPT_VERSION,
    Unsupported,
    find_sources,
    mentioned_items,
    openrouter_writer,
    write_answer,
)
from synthkb.chunk import chunk_pages
from synthkb.database import get_engine
from synthkb.embed import embed_query, embedders_from_env
from synthkb.jobs import fill_embeddings
from synthkb.models import Chunk, Document, Item
from synthkb.parse import parse_pdf
from synthkb.rerank import reranker_from_env

HERE = Path(__file__).resolve().parent
QUESTIONS = json.loads((HERE / "questions.json").read_text())
SPECS = json.loads((HERE / "specs.json").read_text())


def load_manuals(session: Session) -> dict[str, int]:
    """Publish the manuals without specs, so answers come from their text."""
    documents = {}
    for path, facts in SPECS.items():
        data = (HERE.parents[1] / "manuals" / path).read_bytes()
        digest = sha256(data).hexdigest()
        document = session.scalar(select(Document).where(Document.sha256 == digest))
        if document is None:
            document = Document(
                item=Item(maker=facts["maker"], name=facts["name"], kind=facts["kind"]),
                sha256=digest,
                status="published",
                uploaded_by="evals",
                chunks=[
                    Chunk(position=position, page=part.page, text=part.text)
                    for position, part in enumerate(chunk_pages(parse_pdf(data)))
                ],
            )
            session.add(document)
            session.flush()
        documents[Path(path).stem] = document.id
    session.commit()
    return documents


def judge(row: dict, written, document_id: int | None) -> str | None:
    """What is wrong with the answer, or None."""
    checked = written.checked
    if not row.get("answerable", True):
        return None if checked is None else f"should refuse, said {checked.title!r}"
    if checked is None:
        return "refused"
    text = "\n".join([checked.title, *(point.text for point in checked.points)])
    cited = [row for point in checked.points for row in point.citations]
    pages = {row.page for row in cited if row.document_id == document_id}
    if not re.search(row["expect"], text, re.IGNORECASE):
        return f"wrong: {text!r}"
    if not pages or ("pages" in row and not pages & set(row["pages"])):
        return f"cites pages {sorted(pages)}"
    return None


def search_order(question: str, texts: list[str]) -> list[int]:
    """Fails like an unavailable reranker, which leaves the order of search."""
    raise RuntimeError("reranking is off")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("models", nargs="+")
    parser.add_argument("--runs", type=int, default=1)
    parser.add_argument("--no-rerank", action="store_true")
    args = parser.parse_args()
    record = recorder()
    engine = get_engine()
    if engine.url.database != "evals":
        parser.error("DATABASE_URL must name a database called evals")
    embedders = embedders_from_env()
    rerank = search_order if args.no_rerank else reranker_from_env()
    with Session(engine) as session:
        documents = load_manuals(session)
    for _ in fill_embeddings(engine, embedders):
        pass

    found: list = []
    recall = {"asked": 0, "found": 0, "text only": 0}
    pages_found = {}
    for row in QUESTIONS:
        with Session(engine) as session:
            about = mentioned_items(session, row["question"])
        embedding = embed_query(embedders, about.search)
        with Session(engine) as session:
            sources, _ = find_sources(session, about, embedding, rerank)
        recall["text only"] += embedding is None
        if "pages" in row:
            document_id = documents[row["manual"]]
            recall["asked"] += 1
            pages_found[row["question"]] = any(
                source.document_id == document_id and source.page in row["pages"]
                for source in sources
            )
            recall["found"] += pages_found[row["question"]]
        found.append((row, sources, about.guess))
    print(f"retrieval: {recall}")

    client = httpx.Client()
    experiments = []
    for model in args.models:
        write = openrouter_writer(client, os.environ["OPENROUTER_API_KEY"], [model])

        def answer(numbered, write=write):
            number, (row, sources, guess) = numbered
            began, start = datetime.now(UTC), time.monotonic()
            # Every model gets the same sources, so they were found before.
            with tracing.step("evaluation") as step:
                written = write_answer(
                    row["question"], lambda: (sources, []), write, guess
                )
            if isinstance(written.error, Unsupported):
                problem = f"failed the checks: {written.error}"
            elif written.error is not None:
                problem = f"error: {written.error!r}"
            else:
                problem = judge(row, written, documents.get(row.get("manual")))
            took = time.monotonic() - start
            right = "answered right" if row.get("answerable", True) else "refused right"
            scores = {right: (float(problem is None), problem)}
            if row["question"] in pages_found:
                scores["page found"] = (float(pages_found[row["question"]]), None)
            if written.cost is not None:
                # Phoenix would estimate it from a price list of its own.
                scores["cost in US dollars"] = (written.cost, None)
            title = written.checked.title if written.checked else None
            points = written.checked.points if written.checked else []
            run = Run(
                question=row["question"],
                output={
                    "title": title or "Not in the manuals",
                    "points": [point.model_dump() for point in points],
                },
                start=began,
                end=began + timedelta(seconds=took),
                scores=scores,
                repetition=number // len(found) + 1,
                trace_id=step.trace_id,
                error=None if written.error is None else repr(written.error),
            )
            return row, problem, took, written.cost or 0, run

        with ThreadPoolExecutor(8) as pool:
            results = list(pool.map(answer, enumerate(found * args.runs)))
        times = sorted(seconds for _, _, seconds, *_ in results)
        for answerable, label in ((True, "answered right"), (False, "refused right")):
            rows = [
                problem
                for row, problem, *_ in results
                if row.get("answerable", True) is answerable
            ]
            print(f"{model}: {rows.count(None)}/{len(rows)} {label}")
        print(
            f"  median {times[len(times) // 2]:.1f} s, slowest {times[-1]:.1f} s,"
            f" ${sum(cost for *_, cost, _ in results) / len(results):.5f} each"
        )
        for row, problem, *_ in results:
            if problem:
                print(f"  - {row['question']} {problem}")
        settings = {
            "model": model,
            "prompt_version": PROMPT_VERSION,
            "reranked": not args.no_rerank,
        }
        runs = [run for *_, run in results]
        experiments.append(Experiment(model, settings, runs))
    if record:
        record.save("answers", QUESTIONS, experiments, args.runs)


if __name__ == "__main__":
    main()
