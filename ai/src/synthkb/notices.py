"""Telling voters by email that a manual they wanted is published.

There is no separate queue: a vote on a fulfilled request that has no
`notified_at` is due. The time of the next attempt is saved before sending, so a
worker that stops halfway delays a message and rarely repeats one.
"""

import logging
from dataclasses import dataclass
from datetime import timedelta

from sqlalchemy import (
    Boolean,
    ColumnElement,
    Engine,
    Text,
    and_,
    column,
    func,
    or_,
    select,
    table,
    update,
)
from sqlalchemy.orm import Session

from synthkb.mail import Mailer
from synthkb.models import Item, Request, RequestStatus, RequestVote
from synthkb.requests import is_published, lock_requests

MAX_ATTEMPTS = 5
RETRY_DELAY = timedelta(minutes=10)
# News this old is not worth an email, for example after a long outage.
MAX_AGE = timedelta(days=7)

# Better Auth owns this table. Only read it.
users = table(
    "user",
    column("id", Text),
    column("email", Text),
    column("emailVerified", Boolean),
    column("banned", Boolean),
)

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class Notice:
    user_id: str
    email: str
    item_id: int
    title: str


def _votes(user_id: str, item_id: int) -> ColumnElement[bool]:
    """One person's votes that this item fulfilled: they get one email."""
    fulfilled = select(Request.id).where(
        Request.status == RequestStatus.FULFILLED, Request.item_id == item_id
    )
    return and_(
        RequestVote.user_id == user_id,
        RequestVote.request_id.in_(fulfilled),
        RequestVote.notified_at.is_(None),
    )


def claim_notice(session: Session) -> Notice | None:
    # On a new installation the worker can start before `auth migrate` has run.
    if session.scalar(select(func.to_regclass('"user"'))) is None:
        return None
    lock_requests(session)
    row = session.execute(
        select(
            RequestVote.user_id,
            RequestVote.notify_attempts,
            users.c.email,
            Item.id,
            Item.maker,
            Item.name,
        )
        .join(Request, Request.id == RequestVote.request_id)
        .join(Item, Item.id == Request.item_id)
        .join(users, users.c.id == RequestVote.user_id)
        .where(
            Request.status == RequestStatus.FULFILLED,
            is_published(Item.id),
            Request.updated_at > func.now() - MAX_AGE,
            RequestVote.notified_at.is_(None),
            RequestVote.notify_attempts < MAX_ATTEMPTS,
            or_(
                RequestVote.notify_after.is_(None),
                RequestVote.notify_after <= func.now(),
            ),
            users.c.emailVerified,
            users.c.banned.is_not(True),
        )
        .order_by(Request.updated_at, RequestVote.request_id, RequestVote.user_id)
        .limit(1)
    ).first()
    if row is None:
        session.rollback()
        return None
    user_id, attempts, email, item_id, maker, name = row
    session.execute(
        update(RequestVote)
        .where(_votes(user_id, item_id))
        .values(
            notify_attempts=attempts + 1,
            notify_after=func.now() + RETRY_DELAY * 2**attempts,
        )
        .execution_options(synchronize_session=False)
    )
    session.commit()
    return Notice(user_id, email, item_id, f"{maker} {name}")


def send_next_notice(engine: Engine, send: Mailer, web_url: str) -> bool:
    """Send one message if one is due. No transaction is open while sending."""
    with Session(engine) as session:
        notice = claim_notice(session)
    if notice is None:
        return False
    link = f"{web_url.rstrip('/')}/items/{notice.item_id}"
    try:
        send(
            notice.email,
            f"The {notice.title} manual is here",
            f"You voted for the {notice.title} manual on Synth KB. It is published"
            f" now, so you can ask questions about it:\n\n{link}\n\n"
            "You get this one email because you voted for it.\n",
        )
    except Exception as exc:
        # Only the type: SMTP errors repeat the address.
        logger.warning(
            "item %s: could not email a voter: %s", notice.item_id, type(exc).__name__
        )
        return True
    with Session(engine) as session:
        lock_requests(session)
        session.execute(
            update(RequestVote)
            .where(_votes(notice.user_id, notice.item_id))
            .values(notified_at=func.now())
            .execution_options(synchronize_session=False)
        )
        session.commit()
    logger.info("item %s: emailed a voter", notice.item_id)
    return True
