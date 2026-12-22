"""Extracts page text from an uploaded PDF in a separate, limited process.

Uploads are hostile input. The child process gets no environment variables, so
it holds no credentials, and it is killed when it takes too long.
"""

import io
import json
import resource
import subprocess
import sys

from pypdf import PdfReader

from synthkb.extract import ManualPage

MAX_PAGES = 1000
MAX_CHARACTERS = 5_000_000
TIMEOUT_SECONDS = 120
MEMORY_BYTES = 2 * 1024**3


class ParseError(Exception):
    """The file cannot be parsed. Trying again would not help."""


def clean(text: str) -> str:
    """Drop NULs and lone surrogates, which Postgres cannot store."""
    return text.replace("\x00", "").encode("utf-8", "ignore").decode().strip()


def read_pages(data: bytes) -> list[dict[str, object]]:
    try:
        reader = PdfReader(io.BytesIO(data))
        total = len(reader.pages)
        if total > MAX_PAGES:
            raise ParseError(f"PDF has {total} pages; the limit is {MAX_PAGES}")
        pages: list[dict[str, object]] = []
        characters = 0
        for number, page in enumerate(reader.pages, start=1):
            text = clean(page.extract_text() or "")
            characters += len(text)
            if characters > MAX_CHARACTERS:
                raise ParseError("PDF contains too much text")
            if text:
                pages.append({"page": number, "text": text})
    except ParseError:
        raise
    except Exception as exc:
        raise ParseError(f"PDF could not be read: {type(exc).__name__}") from exc
    if not pages:
        raise ParseError("PDF has no extractable text; it may need OCR")
    return pages


def parse_pdf(data: bytes, timeout: float = TIMEOUT_SECONDS) -> list[ManualPage]:
    try:
        child = subprocess.run(
            [sys.executable, "-I", "-m", "synthkb.parse"],
            input=data,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            env={},
            timeout=timeout,
        )
    except subprocess.TimeoutExpired:
        raise ParseError("PDF took too long to parse") from None
    if child.returncode != 0:
        raise ParseError("PDF parser crashed or ran out of memory")
    result = json.loads(child.stdout)
    if "error" in result:
        raise ParseError(result["error"])
    return [ManualPage.model_validate(page) for page in result["pages"]]


def main() -> None:
    if sys.platform == "linux":  # macOS does not enforce this limit
        resource.setrlimit(resource.RLIMIT_AS, (MEMORY_BYTES, MEMORY_BYTES))
    try:
        result: dict[str, object] = {"pages": read_pages(sys.stdin.buffer.read())}
    except ParseError as exc:
        result = {"error": str(exc)}
    sys.stdout.write(json.dumps(result))


if __name__ == "__main__":
    main()
