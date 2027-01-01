from pydantic import BaseModel, ConfigDict, Field, model_validator

from synthkb.extract import ManualPage

MAX_CHARACTERS = 1500
OVERLAP = 200


class Chunking(BaseModel):
    """How to split a manual. web/lib/manuals.ts repeats the limits.

    Answers send 15 chunks to a model, so larger ones make every answer cost more.
    """

    model_config = ConfigDict(extra="forbid", frozen=True)

    characters: int = Field(default=MAX_CHARACTERS, ge=300, le=3000)
    overlap: int = Field(default=OVERLAP, ge=0)

    @model_validator(mode="after")
    def moves_forward(self) -> "Chunking":
        # A part can end halfway, and the next one starts `overlap` before that.
        if self.overlap * 4 > self.characters:
            raise ValueError("overlap may be at most a quarter of characters")
        return self


DEFAULT = Chunking()


def split_text(text: str, chunking: Chunking = DEFAULT) -> list[str]:
    """Split into overlapping parts, preferring paragraph, line and word ends."""
    parts: list[str] = []
    start = 0
    while start < len(text):
        end = min(start + chunking.characters, len(text))
        if end < len(text):
            for separator in ("\n\n", "\n", ". ", " "):
                found = text.rfind(separator, start + chunking.characters // 2, end)
                if found != -1:
                    end = found + len(separator)
                    break
        if part := text[start:end].strip():
            parts.append(part)
        if end == len(text):
            break
        start = end - chunking.overlap
        # Begin the overlap at a word, unless the text has no spaces here.
        space = text.find(" ", start, end - 1)
        if space != -1:
            start = space + 1
    return parts


def with_item_name(item: str, text: str) -> str:
    """What is embedded and reranked for a chunk. The stored chunk is only `text`.

    Pages rarely repeat the product's name, but questions use it.
    """
    return f"{item} manual\n{text}"


def chunk_pages(
    pages: list[ManualPage], chunking: Chunking = DEFAULT
) -> list[ManualPage]:
    """Chunks never span pages, so each one can be cited by page number."""
    return [
        ManualPage(page=page.page, text=part)
        for page in pages
        for part in split_text(page.text, chunking)
    ]
