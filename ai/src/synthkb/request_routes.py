"""Routes for requesting missing manuals, voting, and the admin review of both."""

from datetime import datetime, timedelta
from typing import Annotated

from fastapi import APIRouter, Query
from pydantic import AfterValidator, BaseModel, ConfigDict, StringConstraints
from sqlalchemy import and_, delete, func, literal, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from synthkb.auth import CurrentAdmin, CurrentUser, MaybeUser
from synthkb.documents import DatabaseSession, Rejection, error
from synthkb.models import Item, Request, RequestStatus, RequestVote
from synthkb.requests import (
    ACTIVE,
    is_published,
    lock_requests,
    match_key,
    published_item,
)

DAILY_REQUESTS = 10
CLOSED_SHOWN = 20

router = APIRouter()


def has_letters(text: str) -> str:
    """Names of only punctuation would all count as the same request."""
    if not any(character.isalnum() for character in text):
        raise ValueError("needs a letter or digit")
    return text


Name = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True,
        min_length=1,
        max_length=100,
        pattern=r"^[^\x00-\x1f\x7f]+$",
    ),
    AfterValidator(has_letters),
]


class NewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    maker: Name
    name: Name


class RequestResult(BaseModel):
    id: int
    created: bool
    # False when the caller had already voted for it.
    vote_added: bool


class RequestView(BaseModel):
    """Never says who asked or voted, only whether the caller did."""

    id: int
    maker: str
    name: str
    status: RequestStatus
    votes: int
    voted: bool
    created_at: datetime
    reason: str | None
    item_id: int | None


class RequestBoard(BaseModel):
    active: list[RequestView]
    total: int
    # Recently published ones, and declined ones the caller voted for. Admins
    # see all declined ones.
    closed: list[RequestView]


class Merge(BaseModel):
    into: int


class Fulfilment(BaseModel):
    item_id: int


@router.get("/requests")
def list_requests(
    user: MaybeUser,
    session: DatabaseSession,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0, le=100_000)] = 0,
) -> RequestBoard:
    voted = (
        select(RequestVote.request_id)
        .where(
            RequestVote.request_id == Request.id,
            RequestVote.user_id == (user.id if user else None),
        )
        .exists()
    )
    query = select(Request, voted.label("voted"))
    active = Request.status.in_(ACTIVE)
    declined = Request.status == RequestStatus.DECLINED
    if user is None or user.role != "admin":
        declined = and_(declined, voted)
    fulfilled = and_(
        Request.status == RequestStatus.FULFILLED, is_published(Request.item_id)
    )

    def views(rows) -> list[RequestView]:
        return [
            RequestView(
                id=row.id,
                maker=row.maker,
                name=row.name,
                status=row.status,
                votes=row.votes,
                voted=mine,
                created_at=row.created_at,
                reason=row.reason,
                item_id=row.item_id,
            )
            for row, mine in session.execute(rows)
        ]

    return RequestBoard(
        active=views(
            query.where(active)
            .order_by(Request.votes.desc(), Request.id)
            .limit(limit)
            .offset(offset)
        ),
        total=session.scalar(select(func.count()).select_from(Request).where(active)),
        closed=views(
            query.where(or_(fulfilled, declined))
            .order_by(Request.updated_at.desc(), Request.id.desc())
            .limit(CLOSED_SHOWN)
        ),
    )


def add_vote(session: Session, request_id: int, user_id: str) -> bool:
    added = session.execute(
        insert(RequestVote)
        .values(request_id=request_id, user_id=user_id)
        .on_conflict_do_nothing()
        .returning(RequestVote.request_id)
    )
    return added.first() is not None


def earlier_request(session: Session, body: NewRequest) -> Request | None:
    """The latest request for the same thing, or the one it was merged into."""
    earlier = session.scalar(
        select(Request)
        .where(Request.match_key == match_key(literal(body.maker), literal(body.name)))
        .order_by(Request.status.in_(ACTIVE).desc(), Request.id.desc())
        .limit(1)
    )
    if earlier is not None and earlier.merged_into is not None:
        return session.get_one(Request, earlier.merged_into)
    return earlier


@router.post("/requests")
def create_request(
    body: NewRequest, user: CurrentUser, session: DatabaseSession
) -> RequestResult:
    """Ask for a manual, or vote for it if someone already did."""
    lock_requests(session)
    item_id = published_item(session, body.maker, body.name)
    earlier = earlier_request(session, body)
    if item_id is None and earlier is not None and earlier.item_id is not None:
        # An admin linked this name to an item with another name.
        item_id = session.scalar(
            select(Item.id).where(Item.id == earlier.item_id, is_published(Item.id))
        )
    if item_id is not None:
        raise error(409, "already_available", item_id=item_id)
    if earlier is not None and earlier.status is RequestStatus.DECLINED:
        raise error(409, "request_declined", reason=earlier.reason)
    if earlier is not None and earlier.status in ACTIVE:
        added = add_vote(session, earlier.id, user.id)
        session.commit()
        return RequestResult(id=earlier.id, created=False, vote_added=added)

    recent = session.scalar(
        select(func.count())
        .select_from(Request)
        .where(
            Request.requested_by == user.id,
            Request.created_at > func.now() - timedelta(days=1),
        )
    )
    if recent >= DAILY_REQUESTS:
        raise error(429, "daily_limit", limit=DAILY_REQUESTS)
    request = Request(
        maker=body.maker,
        name=body.name,
        requested_by=user.id,
        voters=[RequestVote(user_id=user.id)],
    )
    session.add(request)
    session.commit()
    return RequestResult(id=request.id, created=True, vote_added=True)


def locked_request(
    session: Session, request_id: int, *allowed: RequestStatus
) -> Request:
    lock_requests(session)
    request = session.get(Request, request_id)
    if request is None:
        raise error(404, "request_not_found")
    if request.status not in allowed:
        raise error(409, "request_closed", status=request.status)
    return request


@router.put("/requests/{request_id}/vote", status_code=204)
def vote(request_id: int, user: CurrentUser, session: DatabaseSession) -> None:
    locked_request(session, request_id, *ACTIVE)
    add_vote(session, request_id, user.id)
    session.commit()


@router.delete("/requests/{request_id}/vote", status_code=204)
def remove_vote(request_id: int, user: CurrentUser, session: DatabaseSession) -> None:
    locked_request(session, request_id, *ACTIVE)
    session.execute(
        delete(RequestVote).where(
            RequestVote.request_id == request_id, RequestVote.user_id == user.id
        )
    )
    session.commit()


@router.post("/requests/{request_id}/accept", status_code=204)
def accept_request(
    request_id: int, admin: CurrentAdmin, session: DatabaseSession
) -> None:
    """Also reopens a declined request."""
    request = locked_request(
        session, request_id, RequestStatus.OPEN, RequestStatus.DECLINED
    )
    request.status = RequestStatus.ACCEPTED
    request.reason = None
    request.reviewed_by = admin.id
    session.commit()


@router.post("/requests/{request_id}/decline", status_code=204)
def decline_request(
    request_id: int, body: Rejection, admin: CurrentAdmin, session: DatabaseSession
) -> None:
    request = locked_request(session, request_id, *ACTIVE)
    request.status = RequestStatus.DECLINED
    request.reason = body.reason
    request.reviewed_by = admin.id
    session.commit()


@router.post("/requests/{request_id}/fulfil", status_code=204)
def fulfil_request(
    request_id: int, body: Fulfilment, admin: CurrentAdmin, session: DatabaseSession
) -> None:
    """For a request whose wording did not match the item's name."""
    request = locked_request(session, request_id, *ACTIVE)
    if not session.scalar(select(is_published(body.item_id))):
        raise error(409, "item_not_published")
    request.status = RequestStatus.FULFILLED
    request.item_id = body.item_id
    request.reviewed_by = admin.id
    session.commit()


@router.post("/requests/{request_id}/merge", status_code=204)
def merge_request(
    request_id: int, body: Merge, admin: CurrentAdmin, session: DatabaseSession
) -> None:
    """Move the votes to another request, once per user."""
    if body.into == request_id:
        raise error(422, "same_request")
    request = locked_request(session, request_id, *ACTIVE)
    target = locked_request(session, body.into, *ACTIVE)
    votes = select(literal(target.id), RequestVote.user_id).where(
        RequestVote.request_id == request.id
    )
    session.execute(
        insert(RequestVote)
        .from_select(["request_id", "user_id"], votes)
        .on_conflict_do_nothing()
    )
    session.execute(delete(RequestVote).where(RequestVote.request_id == request.id))
    # Keep every merge one step long.
    session.execute(
        update(Request)
        .where(Request.merged_into == request.id)
        .values(merged_into=target.id)
    )
    request.status = RequestStatus.DUPLICATE
    request.merged_into = target.id
    request.reviewed_by = admin.id
    session.commit()
