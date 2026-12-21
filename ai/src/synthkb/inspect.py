from pathlib import Path

from pypdf import PdfReader


def inspect_pdf(path: Path) -> str:
    reader = PdfReader(path)
    total = len(reader.pages)
    ocr_pages: list[int] = []
    for number, page in enumerate(reader.pages, start=1):
        if not (page.extract_text() or "").strip():
            ocr_pages.append(number)
    with_text = total - len(ocr_pages)
    ocr = ", ".join(str(page) for page in ocr_pages) if ocr_pages else "none"
    return "\n".join(
        [
            path.name,
            f"{total} pages",
            f"text coverage: {with_text}/{total}",
            f"pages that need OCR: {ocr}",
        ]
    )
