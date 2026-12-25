"""Pictures of items, which admins choose from the published or uploaded manual.

A picture is part of someone's manual, so it is only shown while that manual is
published, like specs.
"""

from fastapi import APIRouter, Response
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from synthkb.auth import CurrentAdmin
from synthkb.documents import DatabaseSession, FileStorage, error, save_picture
from synthkb.models import Document, DocumentStatus, Item
from synthkb.parse import ParseError, parsing
from synthkb.pictures import Cutout, Suggestion, find_pictures, picture_key
from synthkb.storage import document_key

router = APIRouter()


class PictureChoice(BaseModel):
    document_id: int
    cutout: Cutout


class ItemPicture(BaseModel):
    """None takes the picture away."""

    picture: PictureChoice | None


@router.get("/documents/{document_id}/pictures")
def suggest_pictures(
    document_id: int,
    admin: CurrentAdmin,
    session: DatabaseSession,
    storage: FileStorage,
) -> list[Suggestion]:
    document = session.get(Document, document_id)
    if document is None:
        raise error(404, "document_not_found")
    key = document_key(document.sha256)
    session.rollback()  # no open transaction during the slow parts
    try:
        with parsing:
            return find_pictures(storage.get(key))
    except ParseError:
        raise error(422, "unreadable_pdf") from None


@router.put("/items/{item_id}/picture", status_code=204)
def set_picture(
    item_id: int,
    body: ItemPicture,
    admin: CurrentAdmin,
    session: DatabaseSession,
    storage: FileStorage,
) -> None:
    sha256 = document_id = None
    if body.picture is not None:
        document = session.get(Document, body.picture.document_id)
        if document is None or document.item_id != item_id:
            raise error(404, "document_not_found")
        document_id, file = document.id, document.sha256
        session.rollback()
        sha256 = save_picture(storage, file, body.picture.cutout)
        # Meanwhile it may have been deleted, or moved to another item.
        document = session.get(Document, document_id, with_for_update=True)
        if document is None or document.item_id != item_id:
            raise error(404, "document_not_found")
    item = session.get(Item, item_id, with_for_update=True)
    if item is None:
        raise error(404, "item_not_found")
    item.picture_sha256, item.picture_document_id = sha256, document_id
    session.commit()


def shown_picture(session: Session, item_id: int) -> str | None:
    return session.scalar(
        select(Item.picture_sha256)
        .join(Document, Document.id == Item.picture_document_id)
        .where(Item.id == item_id, Document.status == DocumentStatus.PUBLISHED)
    )


@router.get("/catalog/{item_id}/picture")
def view_picture(
    item_id: int, session: DatabaseSession, storage: FileStorage
) -> Response:
    """Needs no token, like the rest of the catalog."""
    sha256 = shown_picture(session, item_id)
    session.rollback()
    if sha256 is None:
        raise error(404, "picture_not_found")
    return Response(storage.get(picture_key(sha256)), media_type="image/webp")
