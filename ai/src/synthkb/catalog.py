"""Item pages, and the admin review of specs that a model extracted.

The catalog routes need no token: visitors may browse without an account. They
only show items with a published manual, and only specs an admin confirmed.
"""

from enum import StrEnum

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import case, exists, func, select
from sqlalchemy.orm import Session, joinedload

from synthkb.auth import CurrentAdmin
from synthkb.documents import (
    DatabaseSession,
    DocumentSummary,
    Functions,
    ItemSummary,
    error,
)
from synthkb.jobs import ACTIVE, has_active_job
from synthkb.models import (
    Document,
    DocumentStatus,
    IngestionJob,
    Item,
    ItemKind,
    JobKind,
    ModuleFunction,
)
from synthkb.names import Name, corrected, plain
from synthkb.requests import fulfil_matching, is_published
from synthkb.specs import ItemSpecs

router = APIRouter()


class CatalogItem(BaseModel):
    id: int
    maker: str
    name: str
    kind: ItemKind
    aliases: list[str]
    functions: list[ModuleFunction]
    hp: int | None
    # Changes with the picture, for its address. None if there is no picture to show.
    picture: str | None


class PublishedManual(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    type: str
    revision: str | None
    language: str
    source_url: str | None


class ItemPage(BaseModel):
    id: int
    maker: str
    name: str
    kind: ItemKind
    aliases: list[str]
    functions: list[ModuleFunction]
    specs: ItemSpecs | None
    specs_document_id: int | None
    picture: str | None
    documents: list[PublishedManual]


class Aliases(BaseModel):
    aliases: list[Name] = Field(max_length=20)


class ItemFunctions(BaseModel):
    functions: Functions


class SpecsState(StrEnum):
    READY = "ready"
    EXTRACTING = "extracting"
    FAILED = "failed"
    NOT_STARTED = "not_started"


class SpecsReview(BaseModel):
    document: DocumentSummary
    state: SpecsState


class SpecsDetail(SpecsReview):
    reviewed: bool
    specs: ItemSpecs | None
    other_manual_in_use: bool


def confirmed_specs(item: Item, published: set[int]) -> ItemSpecs | None:
    """None too when the manual they cite is no longer published."""
    if item.specs_document_id not in published:
        return None
    return ItemSpecs.model_validate(item.specs)


@router.get("/catalog")
def list_catalog(session: DatabaseSession) -> list[CatalogItem]:
    published = select(Document.id).where(Document.status == DocumentStatus.PUBLISHED)
    rows = session.execute(
        select(
            Item.id,
            Item.maker,
            Item.name,
            Item.kind,
            Item.aliases,
            Item.functions,
            case(
                (
                    Item.specs_document_id.in_(published),
                    Item.specs["hp"]["value"].as_integer(),
                )
            ).label("hp"),
            case(
                (Item.picture_document_id.in_(published), Item.picture_sha256)
            ).label("picture"),
        )
        .where(exists(published.where(Document.item_id == Item.id)))
        .order_by(func.lower(Item.maker), func.lower(Item.name))
    )
    return [CatalogItem.model_validate(row._asdict()) for row in rows]


def matching(items: list[CatalogItem], query: str) -> list[CatalogItem]:
    """Items with every word in their names, or else those it may be a misspelling of."""
    words = plain(query).split()
    if not words:
        return []
    found = [
        item
        for item in items
        if all(
            word in plain(" ".join([item.maker, item.name, *item.aliases]))
            for word in words
        )
    ]
    return found or [
        item for item in items if corrected(query, (item.name, *item.aliases))
    ]


@router.get("/catalog/{item_id}")
def view_item(item_id: int, session: DatabaseSession) -> ItemPage:
    item = session.get(Item, item_id)
    documents = session.scalars(
        select(Document)
        .where(
            Document.item_id == item_id, Document.status == DocumentStatus.PUBLISHED
        )
        .order_by(Document.id)
    ).all()
    if item is None or not documents:
        raise error(404, "item_not_found")
    specs = confirmed_specs(item, {document.id for document in documents})
    return ItemPage(
        id=item.id,
        maker=item.maker,
        name=item.name,
        kind=item.kind,
        aliases=item.aliases,
        functions=item.functions,
        specs=specs,
        specs_document_id=item.specs_document_id if specs else None,
        picture=item.picture_sha256
        if item.picture_document_id in {document.id for document in documents}
        else None,
        documents=[PublishedManual.model_validate(row) for row in documents],
    )


def specs_states(session: Session, documents: list[Document]) -> list[SpecsState]:
    # The newest job of each document decides.
    rows = session.execute(
        select(IngestionJob.document_id, IngestionJob.status)
        .where(
            IngestionJob.document_id.in_([row.id for row in documents]),
            IngestionJob.kind == JobKind.SPECS,
        )
        .order_by(IngestionJob.id)
    )
    jobs = {row.document_id: row.status for row in rows}
    states = []
    for document in documents:
        status = jobs.get(document.id)
        if status in ACTIVE:
            states.append(SpecsState.EXTRACTING)
        elif document.extracted_specs is not None:
            states.append(SpecsState.READY)
        elif status is not None:
            states.append(SpecsState.FAILED)
        else:
            states.append(SpecsState.NOT_STARTED)
    return states


@router.get("/specs")
def list_specs_to_review(
    admin: CurrentAdmin, session: DatabaseSession
) -> list[SpecsReview]:
    """Published manuals whose specs no admin has looked at, oldest first."""
    documents = list(
        session.scalars(
            select(Document)
            .where(
                Document.status == DocumentStatus.PUBLISHED,
                Document.specs_reviewed_by.is_(None),
            )
            .options(joinedload(Document.item))
            .order_by(Document.id)
            .limit(100)
        )
    )
    return [
        SpecsReview(document=DocumentSummary.model_validate(document), state=state)
        for document, state in zip(
            documents, specs_states(session, documents), strict=True
        )
    ]


def published_document(session: Session, document_id: int) -> tuple[Document, Item]:
    """Locked, so a decision and a new job cannot cross."""
    document = session.get(Document, document_id, with_for_update=True)
    if document is None:
        raise error(404, "document_not_found")
    if document.status is not DocumentStatus.PUBLISHED:
        raise error(409, "not_published", status=document.status)
    return document, session.get_one(Item, document.item_id)


@router.get("/documents/{document_id}/specs")
def view_specs(
    document_id: int, admin: CurrentAdmin, session: DatabaseSession
) -> SpecsDetail:
    """The confirmed specs if they came from this manual, otherwise the draft."""
    document, item = published_document(session, document_id)
    in_use = item.specs_document_id == document.id
    specs = item.specs if in_use else document.extracted_specs
    [state] = specs_states(session, [document])
    return SpecsDetail(
        document=DocumentSummary.model_validate(document),
        state=state,
        reviewed=document.specs_reviewed_by is not None,
        specs=ItemSpecs.model_validate(specs) if specs is not None else None,
        other_manual_in_use=item.specs_document_id is not None and not in_use,
    )


@router.put("/documents/{document_id}/specs")
def confirm_specs(
    document_id: int, admin: CurrentAdmin, session: DatabaseSession, specs: ItemSpecs
) -> ItemSummary:
    """Show these specs on the item page, in place of any it has now."""
    document, item = published_document(session, document_id)
    item.specs = specs.model_dump(mode="json")
    item.specs_document_id = document.id
    item.specs_verified_by = document.specs_reviewed_by = admin.id
    session.commit()
    return ItemSummary.model_validate(item)


@router.post("/documents/{document_id}/specs/skip", status_code=204)
def skip_specs(
    document_id: int, admin: CurrentAdmin, session: DatabaseSession
) -> None:
    """Leave the item as it is and take this manual off the list."""
    document, _ = published_document(session, document_id)
    document.specs_reviewed_by = admin.id
    session.commit()


@router.post("/documents/{document_id}/specs/extract", status_code=202)
def extract_again(
    document_id: int, admin: CurrentAdmin, session: DatabaseSession
) -> None:
    document, _ = published_document(session, document_id)
    if has_active_job(session, document.id, JobKind.SPECS):
        raise error(409, "already_running")
    session.add(IngestionJob(document_id=document.id, kind=JobKind.SPECS))
    session.commit()


@router.put("/items/{item_id}/aliases")
def set_aliases(
    item_id: int, body: Aliases, admin: CurrentAdmin, session: DatabaseSession
) -> Aliases:
    """Replace the other names. Two items may share one: "Model D" is made by two."""
    item = session.get(Item, item_id, with_for_update=True)
    if item is None:
        raise error(404, "item_not_found")
    seen = {plain(item.name)}
    aliases = []
    for alias in body.aliases:
        if plain(alias) not in seen:
            seen.add(plain(alias))
            aliases.append(alias)
    item.aliases = aliases
    session.flush()
    # Someone may have requested it by a name we did not know.
    if session.scalar(select(is_published(item_id))):
        fulfil_matching(session, item_id)
    session.commit()
    return Aliases(aliases=aliases)


@router.put("/items/{item_id}/functions")
def set_functions(
    item_id: int, body: ItemFunctions, admin: CurrentAdmin, session: DatabaseSession
) -> ItemFunctions:
    """What the module does, the main function first."""
    item = session.get(Item, item_id, with_for_update=True)
    if item is None:
        raise error(404, "item_not_found")
    if body.functions and item.kind is not ItemKind.MODULE:
        raise error(422, "not_a_module")
    item.functions = [function.value for function in body.functions]
    session.commit()
    return body
