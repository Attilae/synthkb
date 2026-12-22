from synthkb.extract import ManualPage

MAX_CHARACTERS = 1500
OVERLAP = 200


def split_text(text: str) -> list[str]:
    """Split into overlapping parts, preferring paragraph, line and word ends."""
    parts: list[str] = []
    start = 0
    while start < len(text):
        end = min(start + MAX_CHARACTERS, len(text))
        if end < len(text):
            for separator in ("\n\n", "\n", ". ", " "):
                found = text.rfind(separator, start + MAX_CHARACTERS // 2, end)
                if found != -1:
                    end = found + len(separator)
                    break
        if part := text[start:end].strip():
            parts.append(part)
        if end == len(text):
            break
        start = end - OVERLAP
        # Begin the overlap at a word, unless the text has no spaces here.
        space = text.find(" ", start, end - 1)
        if space != -1:
            start = space + 1
    return parts


def chunk_pages(pages: list[ManualPage]) -> list[ManualPage]:
    """Chunks never span pages, so each one can be cited by page number."""
    return [
        ManualPage(page=page.page, text=part)
        for page in pages
        for part in split_text(page.text)
    ]
