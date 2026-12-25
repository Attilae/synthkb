"""Finding product pictures in a PDF, and choosing one for an item."""

import base64
import io

import pytest
from PIL import Image
from pydantic import ValidationError
from pypdf import PdfReader, PdfWriter
from sqlalchemy.orm import Session

from pdfs import write_pdf
from synthkb.models import Document, Item
from synthkb.parse import ParseError
from synthkb.pictures import Cutout, cut_picture, find_pictures
from test_documents import ADMIN, MATHS, approve, client, pdf, storage, upload
from tokens import auth

__all__ = ["client", "pdf", "storage"]  # fixtures

# A red panel with lines on it, left of the middle of a 300 by 300 page.
PANEL = "1 0 0 rg 60 90 60 150 re f 0 g " + " ".join(
    f"65 {y} 50 6 re f" for y in range(100, 230, 12)
)
CUTOUT = {"page": 1, "left": 0.2, "top": 0.2, "right": 0.4, "bottom": 0.7}


@pytest.fixture
def drawn(tmp_path) -> bytes:
    """A page of text, then one with a panel and a line of text."""
    path = tmp_path / "drawn.pdf"
    write_pdf(path, ["Only words", "A panel"], [None, PANEL])
    return path.read_bytes()


def image(data: bytes) -> Image.Image:
    return Image.open(io.BytesIO(data)).convert("RGB")


@pytest.mark.parametrize("rotation", [0, 90])
def test_a_drawing_is_found_and_words_are_not(drawn, rotation) -> None:
    writer = PdfWriter(PdfReader(io.BytesIO(drawn)))
    for page in writer.pages:
        page.rotate(rotation)
    file = io.BytesIO()
    writer.write(file)
    [found] = find_pictures(file.getvalue())
    cutout = found.cutout
    assert cutout.page == 2
    if rotation == 0:
        box = (cutout.left, cutout.top, cutout.right, cutout.bottom)
        assert box == pytest.approx((0.2, 0.2, 0.4, 0.7), abs=0.02)
    for data in (base64.b64decode(found.preview), cut_picture(file.getvalue(), cutout)):
        picture = image(data)
        assert (picture.width < picture.height) is (rotation == 0)
        red, green, _ = picture.getpixel((picture.width // 2, 3))
        assert red > 200 and green < 60


def test_a_pdf_without_drawings_has_no_suggestions(pdf) -> None:
    assert find_pictures(pdf) == []


def test_files_and_pages_that_cannot_be_drawn_are_refused(pdf) -> None:
    with pytest.raises(ParseError):
        find_pictures(b"%PDF-broken")
    with pytest.raises(ParseError):
        cut_picture(pdf, Cutout(**{**CUTOUT, "page": 99}))


@pytest.mark.parametrize(
    "wrong", [{"left": 0.4}, {"right": 1.2}, {"top": 0.9}, {"page": 0}]
)
def test_cutouts_are_inside_the_page(wrong) -> None:
    with pytest.raises(ValidationError):
        Cutout(**{**CUTOUT, **wrong})


def test_an_admin_chooses_a_picture_while_approving(
    client, engine, storage, drawn
) -> None:
    uploaded = upload(client, drawn).json()
    path = f"/documents/{uploaded['document_id']}/pictures"
    assert client.get(path, headers=auth()).status_code == 403
    [found] = client.get(path, headers=auth(**ADMIN)).json()
    body = {**MATHS, "picture": found["cutout"]}
    broken = {**MATHS, "picture": {**found["cutout"], "page": 99}}
    assert approve(client, uploaded["submission_id"], broken).status_code == 422
    assert approve(client, uploaded["submission_id"], body).status_code == 200

    with Session(engine) as session:
        item = session.query(Item).one()
        document = session.get_one(Document, uploaded["document_id"])
        assert item.picture_document_id == document.id
        item_id, sha256 = item.id, item.picture_sha256
        picture = f"/catalog/{item_id}/picture"
        # Not before the manual is published.
        assert client.get(picture).status_code == 404
        document.status = "published"
        session.commit()
        assert client.get("/catalog").json()[0]["picture"] == sha256
        assert client.get(f"/catalog/{item_id}").json()["picture"] == sha256
        shown = client.get(picture)
        assert shown.headers["content-type"] == "image/webp"
        assert image(shown.content).height == pytest.approx(900, abs=2)

        document.status = "withdrawn"
        session.commit()
        assert client.get(picture).status_code == 404


def test_a_picture_can_be_changed_and_taken_away(client, engine, drawn) -> None:
    uploaded = upload(client, drawn).json()
    document_id = uploaded["document_id"]
    item_id = approve(client, uploaded["submission_id"]).json()["item_id"]
    with Session(engine) as session:
        session.get_one(Document, document_id).status = "published"
        session.add(other := Item(maker="Moog", name="DFAM", kind="synth"))
        session.commit()
        other_id = other.id

    def put(picture, item=item_id, role=ADMIN):
        return client.put(
            f"/items/{item}/picture", json={"picture": picture}, headers=auth(**role)
        ).status_code

    choice = {"document_id": document_id, "cutout": {**CUTOUT, "page": 2}}
    assert put(choice, role={}) == 403
    assert put(choice, item=other_id) == 404  # another item's manual
    assert put(choice) == 204
    assert client.get("/catalog").json()[0]["picture"]
    assert put(None) == 204
    assert client.get("/catalog").json()[0]["picture"] is None
    assert put(None, item=999999) == 404
