"""Matching requests for missing manuals with items, and closing them.

Every write to requests or votes holds one lock, so merging, voting and
publishing cannot interleave. There are few of them, and each is short.
"""

from sqlalchemy import ColumnElement, exists, func, literal, or_, select, update
from sqlalchemy.orm import Session

from synthkb.models import Document, DocumentStatus, Item, Request, RequestStatus

ACTIVE = (RequestStatus.OPEN, RequestStatus.ACCEPTED)


def lock_requests(session: Session) -> None:
    """Held until the transaction ends."""
    session.execute(select(func.pg_advisory_xact_lock(func.hashtext("requests"))))


def match_key(maker: object, name: object) -> ColumnElement[str]:
    """The same expression as the generated column Request.match_key."""
    text = func.lower(func.concat(maker, " ", name))
    return func.regexp_replace(text, r"[^\w+]|_", "", "g")


def is_published(item_id: object) -> ColumnElement[bool]:
    return exists().where(
        Document.item_id == item_id, Document.status == DocumentStatus.PUBLISHED
    )


def item_named(maker: str, name: str) -> ColumnElement[bool]:
    """Items that go by this name or alias."""
    wanted = match_key(literal(maker), literal(name))
    alias = func.unnest(Item.aliases).column_valued("alias")
    return or_(
        match_key(Item.maker, Item.name) == wanted,
        exists(
            select(alias).where(match_key(Item.maker, alias) == wanted).correlate(Item)
        ),
    )


def published_item(session: Session, maker: str, name: str) -> int | None:
    """An item with a published manual that goes by this name or alias."""
    return session.scalar(
        select(Item.id)
        .where(item_named(maker, name), is_published(Item.id))
        .order_by(Item.id)
        .limit(1)
    )


def fulfil_matching(session: Session, item_id: int) -> None:
    """Close the requests for an item that is being published.

    Declined ones too: the manual turned up after all.
    """
    lock_requests(session)
    item = session.get_one(Item, item_id)
    keys = [
        match_key(literal(item.maker), literal(name))
        for name in (item.name, *item.aliases)
    ]
    session.execute(
        update(Request)
        .where(
            Request.status.in_((*ACTIVE, RequestStatus.DECLINED)),
            Request.match_key.in_(keys),
        )
        .values(status=RequestStatus.FULFILLED, item_id=item_id, reason=None)
        .execution_options(synchronize_session=False)
    )
