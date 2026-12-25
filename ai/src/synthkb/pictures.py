"""Finds pictures of the product in a manual, for an admin to choose from.

Many manuals draw the panel with lines instead of an image, so there is no file to
take out of the PDF. Pages are rendered, their text is blanked, and what is left in
one piece is a drawing or a photo.

Like parse.py, it reads the file in a child process with limits and no secrets.
"""

import base64
import ctypes
import io
import json
import resource
import subprocess
import sys
from collections.abc import Iterator
from itertools import chain
from typing import Annotated, Any

import pypdfium2 as pdfium
import pypdfium2.raw as raw
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageOps
from pydantic import BaseModel, Field, model_validator

from synthkb.parse import MEMORY_BYTES, ParseError

TIMEOUT_SECONDS = 40
# A panel or an overview of the product comes early.
PAGES = 40
SUGGESTIONS = 15
PREVIEW_PIXELS = 300
PICTURE_PIXELS = 900
# Pages are searched at this size, and in cells of a few pixels.
SEARCH_PIXELS = 600
CELL = 4

Fraction = Annotated[float, Field(ge=0, le=1)]


class Cutout(BaseModel):
    """A part of a page, as fractions of its width and height from the top left."""

    page: int = Field(ge=1)
    left: Fraction
    top: Fraction
    right: Fraction
    bottom: Fraction

    @model_validator(mode="after")
    def has_a_size(self) -> "Cutout":
        if self.right - self.left < 0.01 or self.bottom - self.top < 0.01:
            raise ValueError("the cutout is too small")
        return self


class Suggestion(BaseModel):
    cutout: Cutout
    # A small WebP image, base64.
    preview: str


def text_boxes(page: pdfium.PdfPage, size: tuple[int, int]) -> Iterator[list[int]]:
    """In pixels of the rendered page, whatever its rotation."""

    def pixel(x: float, y: float) -> tuple[int, int]:
        across, down = ctypes.c_int(), ctypes.c_int()
        raw.FPDF_PageToDevice(page, 0, 0, *size, 0, x, y, across, down)
        return across.value, down.value

    text = page.get_textpage()
    for index in range(text.count_rects()):
        left, bottom, right, top = text.get_rect(index)
        (x1, y1), (x2, y2) = pixel(left, bottom), pixel(right, top)
        yield [min(x1, x2) - 1, min(y1, y2) - 1, max(x1, x2) + 1, max(y1, y2) + 1]


def pieces(cells: list[bytearray]) -> Iterator[tuple[int, int, int, int]]:
    """The box around each connected group of marked cells. Clears the cells."""
    height, width = len(cells), len(cells[0])
    for y in range(height):
        for x in range(width):
            if not cells[y][x]:
                continue
            cells[y][x] = 0
            left, top, right, bottom = x, y, x, y
            todo = [(x, y)]
            while todo:
                a, b = todo.pop()
                left, right = min(left, a), max(right, a)
                top, bottom = min(top, b), max(bottom, b)
                for c in range(max(0, a - 1), min(width, a + 2)):
                    for d in range(max(0, b - 1), min(height, b + 2)):
                        if cells[d][c]:
                            cells[d][c] = 0
                            todo.append((c, d))
            yield left, top, right + 1, bottom + 1


def find_on(page: pdfium.PdfPage, number: int) -> Iterator[tuple[float, Cutout]]:
    """What could be a picture, with a score: large, detailed and without much text."""
    image = page.render(scale=SEARCH_PIXELS / max(page.get_size())).to_pil()
    image = image.convert("RGB")
    width, height = image.size
    if min(width, height) < 10 * CELL:
        return
    # The colour of the paper is the most common one near the edge.
    edge = image.resize((60, 60)).crop((1, 1, 59, 3)).getcolors() or []
    paper = max(edge)[1] if edge else (255, 255, 255)
    words = Image.new("L", image.size)
    draw = ImageDraw.Draw(words)
    for box in text_boxes(page, image.size):
        draw.rectangle(box, fill=255)
    blank = Image.new("RGB", image.size, paper)
    drawn = Image.composite(blank, image, words)
    marks = ImageChops.difference(drawn, blank).convert("L")
    detail = drawn.convert("L").filter(ImageFilter.FIND_EDGES).point(
        lambda value: 255 if value > 24 else 0
    )
    columns, rows = -(-width // CELL), -(-height // CELL)

    def boxes(faintest: int) -> Iterator[tuple[int, int, int, int]]:
        inked = marks.point(lambda value: 255 if value > faintest else 0)
        grid = inked.crop((0, 0, columns * CELL, rows * CELL)).reduce(CELL)
        data = grid.point(lambda value: 1 if value else 0).tobytes()
        yield from pieces(
            [bytearray(data[y * columns : (y + 1) * columns]) for y in range(rows)]
        )

    # Some panels are a grey that is almost white. Others are only found without the
    # faint frame or watermark of their page.
    for left, top, right, bottom in chain(boxes(4), boxes(10)):
        across, down = (right - left) / columns, (bottom - top) / rows
        if min((right - left), (bottom - top)) < 8 or across * down < 0.02:
            continue
        box = (
            left * CELL,
            top * CELL,
            min(width, right * CELL),
            min(height, bottom * CELL),
        )

        def covered(layer: Image.Image) -> float:
            part = layer.crop(box)
            return part.histogram()[255] / (part.width * part.height)

        busy = min(1.0, covered(detail) * 5)
        score = min(0.4, across * down) ** 0.5 * busy * (1 - min(1, covered(words) * 2))
        # The whole product is shown first, details and screens later.
        score /= 1 + number / 15
        if score > 0.03:
            yield (
                score,
                Cutout(
                    page=number,
                    left=round(box[0] / width, 4),
                    top=round(box[1] / height, 4),
                    right=round(box[2] / width, 4),
                    bottom=round(box[3] / height, 4),
                ),
            )


def draw_cutout(page: pdfium.PdfPage, cutout: Cutout, pixels: int) -> bytes:
    width, height = page.get_size()
    across = (cutout.right - cutout.left) * width
    down = (cutout.bottom - cutout.top) * height
    image = page.render(
        scale=pixels / max(across, down),
        crop=(
            cutout.left * width,
            (1 - cutout.bottom) * height,
            (1 - cutout.right) * width,
            cutout.top * height,
        ),
    ).to_pil()
    image = image.convert("RGB")
    _, colour = image.convert("HSV").getchannel("S").getextrema()
    if colour < 50:
        # Line drawings can be so pale that nothing shows on a small card.
        image = ImageOps.autocontrast(image, preserve_tone=True)
    file = io.BytesIO()
    image.save(file, "WEBP", quality=85, method=4)
    return file.getvalue()


def alike(a: Cutout, b: Cutout) -> bool:
    """Nearly the same part of the same page."""
    across = min(a.right, b.right) - max(a.left, b.left)
    down = min(a.bottom, b.bottom) - max(a.top, b.top)
    if a.page != b.page or across <= 0 or down <= 0:
        return False
    larger = max((c.right - c.left) * (c.bottom - c.top) for c in (a, b))
    return across * down > 0.9 * larger


def suggestions(pdf: pdfium.PdfDocument) -> list[dict[str, Any]]:
    found = []
    for index in range(min(PAGES, len(pdf))):
        page = pdf[index]
        found += find_on(page, index + 1)
        page.close()
    found.sort(key=lambda pair: -pair[0])
    chosen: list[dict[str, Any]] = []
    cutouts: list[Cutout] = []
    seen = set()
    for _, cutout in found:
        if any(alike(cutout, other) for other in cutouts):
            continue
        preview = draw_cutout(pdf[cutout.page - 1], cutout, PREVIEW_PIXELS)
        # The same drawing is often on several pages.
        if preview in seen:
            continue
        seen.add(preview)
        cutouts.append(cutout)
        text = base64.b64encode(preview).decode()
        chosen.append({"cutout": cutout.model_dump(), "preview": text})
        if len(chosen) == SUGGESTIONS:
            break
    return chosen


def run(data: bytes, *arguments: str) -> Any:
    try:
        child = subprocess.run(
            [sys.executable, "-I", "-m", "synthkb.pictures", *arguments],
            input=data,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            env={},
            timeout=TIMEOUT_SECONDS,
        )
    except subprocess.TimeoutExpired:
        raise ParseError("PDF took too long to draw") from None
    if child.returncode != 0:
        raise ParseError("PDF could not be drawn")
    return json.loads(child.stdout)


def picture_key(sha256: str) -> str:
    return f"pictures/{sha256}.webp"


def find_pictures(data: bytes) -> list[Suggestion]:
    """The most likely ones first."""
    return [Suggestion.model_validate(row) for row in run(data)]


def cut_picture(data: bytes, cutout: Cutout) -> bytes:
    """A WebP image."""
    return base64.b64decode(run(data, cutout.model_dump_json()))


def main() -> None:
    if sys.platform == "linux":  # macOS does not enforce this limit
        resource.setrlimit(resource.RLIMIT_AS, (MEMORY_BYTES, MEMORY_BYTES))
    pdf = pdfium.PdfDocument(sys.stdin.buffer.read())
    result: Any
    if len(sys.argv) > 1:
        cutout = Cutout.model_validate_json(sys.argv[1])
        page = pdf[cutout.page - 1]
        result = base64.b64encode(draw_cutout(page, cutout, PICTURE_PIXELS)).decode()
    else:
        result = suggestions(pdf)
    sys.stdout.write(json.dumps(result))


if __name__ == "__main__":
    main()
