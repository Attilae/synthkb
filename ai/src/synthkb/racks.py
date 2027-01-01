"""Saved racks: someone's modules, with the case and supply they are in.

Checking a rack needs no token, because visitors may plan one without saving it. It
is plain arithmetic over public specs; see rack.py.
"""

from collections.abc import Iterable
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from synthkb.answers import lock, published_items
from synthkb.auth import CurrentUser
from synthkb.documents import DatabaseSession, error
from synthkb.models import Document, PatchSuggestion, SavedRack
from synthkb.names import Name
from synthkb.rack import Pick, Rack, RackReport, check_rack, load_modules

MAX_RACKS = 20
MAX_MODULES = 60

router = APIRouter()


class RackContents(BaseModel):
    model_config = ConfigDict(extra="forbid")

    modules: Annotated[list[Pick], Field(min_length=1, max_length=MAX_MODULES)]
    rack: Rack

    @field_validator("modules")
    @classmethod
    def each_once(cls, picks: list[Pick]) -> list[Pick]:
        if len({pick.item_id for pick in picks}) < len(picks):
            raise ValueError("give each item once, with a quantity")
        return picks


class RackBody(RackContents):
    name: Name


class RackManual(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    source_url: str | None


class RackCheck(BaseModel):
    report: RackReport
    # Items without a published manual. The report says nothing about them.
    unavailable: list[int]
    # What the page numbers in the report belong to.
    manuals: list[RackManual]


class RackSummary(BaseModel):
    id: int
    name: str
    modules: int
    updated_at: datetime


class RackPage(BaseModel):
    id: int
    name: str
    modules: list[Pick]
    rack: Rack
    check: RackCheck


class RackSaved(BaseModel):
    id: int


def picks_of(rack: SavedRack) -> list[Pick]:
    return [Pick.model_validate(module) for module in rack.modules]


def available(session: Session, item_ids: Iterable[int]) -> set[int]:
    return set(session.scalars(published_items(list(item_ids))))


def check(session: Session, picks: list[Pick], rack: Rack) -> RackCheck:
    modules = load_modules(session, picks, missing_ok=True)
    report = check_rack(modules, rack)
    cited = [row.document_id for row in modules if row.document_id is not None]
    known = available(session, (pick.item_id for pick in picks))
    return RackCheck(
        report=report,
        unavailable=[pick.item_id for pick in picks if pick.item_id not in known],
        manuals=[
            RackManual.model_validate(row)
            for row in session.scalars(
                select(Document).where(Document.id.in_(cited)).order_by(Document.id)
            )
        ],
    )


def own_rack(
    session: Session, rack_id: int, user_id: str, for_update: bool = False
) -> SavedRack:
    rack = session.get(SavedRack, rack_id, with_for_update=for_update)
    if rack is None or rack.user_id != user_id:
        raise error(404, "rack_not_found")
    return rack


def fill(session: Session, rack: SavedRack, body: RackBody) -> None:
    """A module that has become unavailable may stay, but not be added."""
    asked = {pick.item_id for pick in body.modules}
    had = {pick.item_id for pick in picks_of(rack)} if rack.modules else set()
    if asked - had - available(session, asked):
        raise error(404, "item_not_found")
    rack.name = body.name
    rack.modules = [pick.model_dump() for pick in body.modules]
    for field, value in body.rack.model_dump().items():
        setattr(rack, field, value)


@router.post("/racks/check")
def check_unsaved(body: RackContents, session: DatabaseSession) -> RackCheck:
    return check(session, body.modules, body.rack)


@router.get("/racks")
def list_racks(user: CurrentUser, session: DatabaseSession) -> list[RackSummary]:
    """The one that was changed last comes first."""
    racks = session.scalars(
        select(SavedRack)
        .where(SavedRack.user_id == user.id)
        .order_by(SavedRack.updated_at.desc(), SavedRack.id.desc())
    )
    return [
        RackSummary(
            id=rack.id,
            name=rack.name,
            modules=sum(pick.quantity for pick in picks_of(rack)),
            updated_at=rack.updated_at,
        )
        for rack in racks
    ]


@router.post("/racks", status_code=201)
def save_rack(body: RackBody, user: CurrentUser, session: DatabaseSession) -> RackSaved:
    lock(session, f"racks {user.id}")
    count = session.scalar(
        select(func.count()).select_from(SavedRack).where(SavedRack.user_id == user.id)
    )
    if count >= MAX_RACKS:
        raise error(409, "too_many_racks", limit=MAX_RACKS)
    rack = SavedRack(user_id=user.id)
    fill(session, rack, body)
    session.add(rack)
    session.commit()
    return RackSaved(id=rack.id)


@router.get("/racks/{rack_id}")
def view_rack(rack_id: int, user: CurrentUser, session: DatabaseSession) -> RackPage:
    saved = own_rack(session, rack_id, user.id)
    picks = picks_of(saved)
    rack = Rack(**{field: getattr(saved, field) for field in Rack.model_fields})
    return RackPage(
        id=saved.id,
        name=saved.name,
        modules=picks,
        rack=rack,
        check=check(session, picks, rack),
    )


@router.put("/racks/{rack_id}")
def change_rack(
    rack_id: int, body: RackBody, user: CurrentUser, session: DatabaseSession
) -> RackSaved:
    rack = own_rack(session, rack_id, user.id, for_update=True)
    fill(session, rack, body)
    session.commit()
    return RackSaved(id=rack.id)


@router.delete("/racks/{rack_id}", status_code=204)
def delete_rack(rack_id: int, user: CurrentUser, session: DatabaseSession) -> None:
    """Its suggestions go too. Only that they were asked for stays, for the limit."""
    rack = own_rack(session, rack_id, user.id, for_update=True)
    session.execute(
        update(PatchSuggestion)
        .where(PatchSuggestion.rack_id == rack.id)
        .values(goal=None, patches=[], left_out=[], rack_id=None)
    )
    session.delete(rack)
    session.commit()
