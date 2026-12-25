from pathlib import Path

from pypdf import PdfWriter
from pypdf.generic import ContentStream, DictionaryObject, NameObject


def write_pdf(
    path: Path, pages: list[str | None], drawings: list[str | None] | None = None
) -> None:
    """`drawings` are PDF drawing commands, one entry per page."""
    writer = PdfWriter()
    for text, drawing in zip(pages, drawings or [None] * len(pages), strict=True):
        page = writer.add_blank_page(width=300, height=300)
        if not text:
            continue
        font = DictionaryObject(
            {
                NameObject("/Type"): NameObject("/Font"),
                NameObject("/Subtype"): NameObject("/Type1"),
                NameObject("/BaseFont"): NameObject("/Helvetica"),
            }
        )
        page[NameObject("/Resources")] = DictionaryObject(
            {
                NameObject("/Font"): DictionaryObject(
                    {NameObject("/F1"): writer._add_object(font)}
                )
            }
        )
        stream = ContentStream(None, None)
        words = f"BT /F1 12 Tf 40 {30 if drawing else 150} Td ({text}) Tj ET"
        stream.set_data(f"{words} {drawing or ''}".encode())
        page.replace_contents(stream)
    writer.write(path)
