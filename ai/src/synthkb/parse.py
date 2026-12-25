"""Extracts page text from an uploaded PDF in a separate, limited process.

Uploads are hostile input. The child process gets no environment variables, so
it holds no credentials, and it is killed when it takes too long.
"""

import io
import json
import resource
import subprocess
import sys
import threading

from pypdf import PdfReader

from synthkb.extract import MAX_PAGES, ManualPage

MAX_CHARACTERS = 5_000_000
TIMEOUT_SECONDS = 120
MEMORY_BYTES = 2 * 1024**3
# The title, version and copyright are nearly always on these pages.
FIRST_PAGES = 6
LAST_PAGES = 2
ENDS_ONLY = "--ends-only"

# One file at a time in the API: a hostile one can take a lot of memory, and the API
# has to survive it.
parsing = threading.Lock()


class ParseError(Exception):
    """The file cannot be parsed. Trying again would not help."""


def clean(text: str) -> str:
    """Drop NULs and lone surrogates, which Postgres cannot store."""
    return text.replace("\x00", "").encode("utf-8", "ignore").decode().strip()


def read_pages(data: bytes, ends_only: bool = False) -> list[dict[str, object]]:
    """With `ends_only`, just the first and last pages, and a scan is no error."""
    try:
        reader = PdfReader(io.BytesIO(data))
        total = len(reader.pages)
        if total > MAX_PAGES:
            raise ParseError(f"PDF has {total} pages; the limit is {MAX_PAGES}")
        pages: list[dict[str, object]] = []
        characters = 0
        for number in range(1, total + 1):
            if ends_only and FIRST_PAGES < number <= total - LAST_PAGES:
                continue
            text = clean(reader.pages[number - 1].extract_text() or "")
            characters += len(text)
            if characters > MAX_CHARACTERS:
                raise ParseError("PDF contains too much text")
            if text:
                pages.append({"page": number, "text": text})
    except ParseError:
        raise
    except Exception as exc:
        raise ParseError(f"PDF could not be read: {type(exc).__name__}") from exc
    if not pages and not ends_only:
        raise ParseError("PDF has no extractable text; it may need OCR")
    return pages


def parse_pdf(
    data: bytes, timeout: float = TIMEOUT_SECONDS, ends_only: bool = False
) -> list[ManualPage]:
    command = [sys.executable, "-I", "-m", "synthkb.parse"]
    if ends_only:
        command.append(ENDS_ONLY)
    try:
        child = subprocess.run(
            command,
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
        pages = read_pages(sys.stdin.buffer.read(), ENDS_ONLY in sys.argv[1:])
        result: dict[str, object] = {"pages": pages}
    except ParseError as exc:
        result = {"error": str(exc)}
    sys.stdout.write(json.dumps(result))


if __name__ == "__main__":
    main()
