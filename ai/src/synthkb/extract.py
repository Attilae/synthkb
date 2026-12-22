from typing import Protocol

from pydantic import BaseModel, Field, ValidationError, field_validator

from synthkb.specs import Cited, ItemSpecs

# Uploads with more pages are refused, so every published manual fits.
MAX_PAGES = 1000


class ManualPage(BaseModel):
    page: int = Field(ge=1)
    text: str


class ExtractSpecsRequest(BaseModel):
    pages: list[ManualPage] = Field(min_length=1, max_length=MAX_PAGES)

    @field_validator("pages")
    @classmethod
    def pages_are_unique(cls, pages: list[ManualPage]) -> list[ManualPage]:
        numbers = [page.page for page in pages]
        if len(numbers) != len(set(numbers)):
            raise ValueError("page numbers must be unique")
        return pages


class Extractor(Protocol):
    async def extract_specs(self, pages: list[ManualPage]) -> object: ...


class InvalidSpecs(ValueError):
    """The extractor returned data that is not a valid ItemSpecs citation."""


def cited_pages(specs: ItemSpecs) -> set[int]:
    pages: set[int] = set()
    for name in ItemSpecs.model_fields:
        value = getattr(specs, name)
        if isinstance(value, Cited):
            pages.add(value.page)
        elif name == "cv_ranges" and value is not None:
            pages.update(item.page for item in value)
    return pages


def validate_extracted(raw: object, pages: list[ManualPage]) -> ItemSpecs:
    try:
        specs = raw if isinstance(raw, ItemSpecs) else ItemSpecs.model_validate(raw)
    except ValidationError as exc:
        raise InvalidSpecs("extractor output is not valid ItemSpecs") from exc
    allowed = {page.page for page in pages}
    unknown = cited_pages(specs) - allowed
    if unknown:
        cited = ", ".join(str(page) for page in sorted(unknown))
        raise InvalidSpecs(f"cited pages were not in the request: {cited}")
    return specs


def format_pages(pages: list[ManualPage]) -> str:
    blocks = [
        f'<page number="{page.page}">\n{page.text}\n</page>' for page in pages
    ]
    return "\n\n".join(blocks)
