from pathlib import Path

import pytest
from pypdf import PdfWriter
from pypdf.generic import ContentStream, DictionaryObject, NameObject
from typer.testing import CliRunner

from synthkb.cli import app
from synthkb.inspect import inspect_pdf


def write_pdf(path: Path, pages: list[str | None]) -> None:
    writer = PdfWriter()
    for text in pages:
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
        stream.set_data(f"BT /F1 12 Tf 40 150 Td ({text}) Tj ET".encode())
        page.replace_contents(stream)
    writer.write(path)


@pytest.fixture
def manual(tmp_path: Path) -> Path:
    path = tmp_path / "manual.pdf"
    write_pdf(path, ["Oscillator", None, "Filter"])
    return path


def test_inspect_pdf_lists_pages_coverage_and_ocr(manual: Path) -> None:
    assert inspect_pdf(manual) == (
        "manual.pdf\n"
        "3 pages\n"
        "text coverage: 2/3\n"
        "pages that need OCR: 2"
    )


def test_inspect_pdf_reports_no_ocr_when_every_page_has_text(tmp_path: Path) -> None:
    path = tmp_path / "digital.pdf"
    write_pdf(path, ["VCO", "VCF"])

    assert inspect_pdf(path) == (
        "digital.pdf\n"
        "2 pages\n"
        "text coverage: 2/2\n"
        "pages that need OCR: none"
    )


def test_kb_inspect_prints_the_report(manual: Path) -> None:
    result = CliRunner().invoke(app, ["inspect", str(manual)])

    assert result.exit_code == 0
    assert result.output == (
        "manual.pdf\n"
        "3 pages\n"
        "text coverage: 2/3\n"
        "pages that need OCR: 2\n"
    )
