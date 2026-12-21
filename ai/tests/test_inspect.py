from pathlib import Path

import pytest
from typer.testing import CliRunner

from pdfs import write_pdf
from synthkb.cli import app
from synthkb.inspect import inspect_pdf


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
