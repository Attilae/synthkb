"""Compare models at spec extraction on the week 1 manuals.

    uv run --env-file ../.env python evals/compare_specs.py MODEL [MODEL ...]

This sends the text of those manuals to OpenRouter and costs money. The answers
in specs.json were read from the manuals by hand: null means the manual does not
state it, and a field that is left out is ambiguous and not scored.
"""

import argparse
import asyncio
import json
import os
import re
import time
from pathlib import Path

import httpx

from synthkb.extract import ManualPage, cited_pages
from synthkb.openrouter import OpenRouterExtractor
from synthkb.parse import parse_pdf
from synthkb.specs import ItemSpecs

MANUALS = Path(__file__).resolve().parents[2] / "manuals"
EXPECTED = json.loads((Path(__file__).parent / "specs.json").read_text())


def plain(text: str) -> str:
    return re.sub(r"[^a-z0-9 ]", "", text.lower())


def matches(expected: object, value: object) -> bool:
    if expected is True:
        return True  # any description will do
    if isinstance(expected, str):
        return plain(expected) in plain(str(value))
    return expected == value


def on_page(value: object, text: str) -> bool:
    """Whether the cited page contains the value."""
    if isinstance(value, str):
        return any(word in plain(text) for word in plain(value).split())
    return bool(re.search(rf"(?<![\d.]){abs(value):g}(?!\.?\d)", text))


def score(
    expected: dict, specs: ItemSpecs, pages: list[ManualPage]
) -> tuple[int, list[str]]:
    texts = {page.page: page.text for page in pages}
    right, problems = 0, []
    if unknown := cited_pages(specs) - set(texts):
        problems.append(f"cited pages that do not exist: {sorted(unknown)}")
    for field, answer in expected.items():
        cited = getattr(specs, field)
        if answer is None and cited is None:
            right += 1
        elif answer is None:
            problems.append(f"{field}: invented {cited.value!r} (page {cited.page})")
        elif cited is None:
            problems.append(f"{field}: missed {answer!r}")
        elif not matches(answer, cited.value):
            problems.append(f"{field}: {cited.value!r}, not {answer!r}")
        elif field not in ("kind", "midi") and not on_page(
            cited.value, texts.get(cited.page, "")
        ):
            problems.append(f"{field}: {cited.value!r} is not on page {cited.page}")
        else:
            right += 1
    for item in specs.cv_ranges or []:
        text = texts.get(item.page, "")
        if not (on_page(item.min_v, text) and on_page(item.max_v, text)):
            problems.append(f"cv_ranges: {item!r} is not on its page")
    return right, problems


async def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("models", nargs="+")
    parser.add_argument("--runs", type=int, default=1)
    args = parser.parse_args()
    manuals = {name: parse_pdf((MANUALS / name).read_bytes()) for name in EXPECTED}
    limit = asyncio.Semaphore(6)

    async with httpx.AsyncClient() as client:

        async def run(model: str, name: str):
            extractor = OpenRouterExtractor(
                client, os.environ["OPENROUTER_API_KEY"], [model]
            )
            async with limit:
                start = time.monotonic()
                try:
                    result = await extractor.extract(manuals[name])
                except Exception as exc:
                    return model, name, 0, [f"failed: {exc!r}"], 0, 0, 0
                seconds = time.monotonic() - start
            right, problems = score(EXPECTED[name], result.output, manuals[name])
            ranges = len(result.output.cv_ranges or [])
            return model, name, right, problems, seconds, result.cost or 0, ranges

        results = await asyncio.gather(
            *(
                run(model, name)
                for model in args.models
                for name in EXPECTED
                for _ in range(args.runs)
            )
        )

    total = args.runs * sum(len(fields) for fields in EXPECTED.values())
    for model in args.models:
        rows = [row for row in results if row[0] == model]
        print(
            f"\n{model}: {sum(row[2] for row in rows)}/{total} right,"
            f" {sum(row[6] for row in rows)} CV ranges,"
            f" slowest {max(row[4] for row in rows):.0f} s,"
            f" ${sum(row[5] for row in rows):.4f}"
        )
        for _, name, _, problems, *_ in rows:
            for problem in problems:
                print(f"  {Path(name).stem}: {problem}")


if __name__ == "__main__":
    asyncio.run(main())
