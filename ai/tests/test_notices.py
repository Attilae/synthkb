"""Which voters are emailed, once, and what happens when sending fails."""

import smtplib

import pytest
from sqlalchemy import func, select, text, update
from sqlalchemy.orm import Session

from synthkb import mail
from synthkb.mail import mailer_from_env, smtp_mailer
from synthkb.models import Document, Item, Request, RequestVote
from synthkb.notices import MAX_ATTEMPTS, send_next_notice

WEB = "https://synthkb.example/"


@pytest.fixture
def people(engine):
    """Better Auth's table, which is not in our migrations."""
    with engine.begin() as connection:
        connection.execute(
            text(
                'CREATE TABLE "user" (id text PRIMARY KEY, email text NOT NULL,'
                ' "emailVerified" boolean NOT NULL, banned boolean)'
            )
        )
        connection.execute(
            text(
                """INSERT INTO "user" VALUES ('ann', 'ann@x.test', true, NULL),
                ('bob', 'bob@x.test', true, false),
                ('new', 'new@x.test', false, NULL),
                ('bad', 'bad@x.test', true, true)"""
            )
        )
    yield
    with engine.begin() as connection:
        connection.execute(text('DROP TABLE "user"'))


@pytest.fixture
def fulfil(engine, people):
    """Requests with voters that one item fulfilled."""

    def add(*voters, status="published", names=("Maths",)) -> int:
        with Session(engine) as session:
            item = Item(maker="Make Noise", name="Maths", kind="module")
            document = Document(
                item=item, sha256="a" * 64, status=status, uploaded_by="u"
            )
            session.add_all([item, document])
            session.flush()
            session.add_all(
                Request(
                    maker="Make Noise",
                    name=name,
                    requested_by="ann",
                    status="fulfilled",
                    item_id=item.id,
                    voters=[RequestVote(user_id=voter) for voter in voters],
                )
                for name in names
            )
            session.commit()
            return item.id

    return add


class Outbox:
    def __init__(self) -> None:
        self.sent: list = []
        self.down = False

    def __call__(self, *message) -> None:
        if self.down:
            raise smtplib.SMTPServerDisconnected("down")
        self.sent.append(message)


def drain(engine, outbox) -> int:
    return sum(iter(lambda: send_next_notice(engine, outbox, WEB), False))


def later(engine) -> None:
    with Session(engine) as session:
        session.execute(update(RequestVote).values(notify_after=func.now()))
        session.commit()


def test_each_confirmed_voter_gets_one_email(engine, fulfil) -> None:
    item_id = fulfil("ann", "bob", "new", "bad", names=("Maths", "Maths 2"))
    outbox = Outbox()
    drain(engine, outbox)
    assert sorted(to for to, *_ in outbox.sent) == ["ann@x.test", "bob@x.test"]
    _, subject, body = outbox.sent[0]
    assert subject == "The Make Noise Maths manual is here"
    assert f"https://synthkb.example/items/{item_id}\n" in body
    later(engine)
    assert drain(engine, outbox) == 0


def test_a_failed_email_is_retried_later_but_not_forever(engine, fulfil) -> None:
    fulfil("ann")
    outbox = Outbox()
    outbox.down = True
    assert drain(engine, outbox) == 1  # and not again right away
    outbox.down = False
    assert drain(engine, outbox) == 0
    later(engine)
    assert drain(engine, outbox) == 1
    assert len(outbox.sent) == 1

    with Session(engine) as session:
        session.execute(update(RequestVote).values(notified_at=None, notify_attempts=0))
        session.commit()
    outbox.down = True
    for _ in range(MAX_ATTEMPTS + 2):
        later(engine)
        drain(engine, outbox)
    with Session(engine) as session:
        assert session.scalar(select(RequestVote.notify_attempts)) == MAX_ATTEMPTS


def test_the_worker_can_start_before_there_are_accounts(engine) -> None:
    assert drain(engine, Outbox()) == 0


def test_withdrawn_manuals_and_old_news_are_not_sent(engine, fulfil) -> None:
    fulfil("ann", status="withdrawn")
    outbox = Outbox()
    assert drain(engine, outbox) == 0
    with Session(engine) as session:
        session.execute(update(Document).values(status="published"))
        session.execute(
            text("UPDATE requests SET updated_at = now() - interval '8 days'")
        )
        session.commit()
    assert drain(engine, outbox) == 0


class FakeSmtp:
    log: list = []

    def __init__(self, host, port, **_) -> None:
        self.log.append((type(self).__name__, host, port))

    def __enter__(self):
        return self

    def __exit__(self, *_) -> None: ...

    def starttls(self, context) -> None:
        self.log.append("starttls")

    def login(self, user, password) -> None:
        self.log.append((user, password))

    def send_message(self, message) -> None:
        self.log.append(message["Subject"])


class FakeSmtpSsl(FakeSmtp): ...


@pytest.mark.parametrize(
    ("url", "steps"),
    [
        ("smtp://localhost:1025", [("FakeSmtp", "localhost", 1025)]),
        (
            "smtp://me:p%40ss@mail.test",
            [("FakeSmtp", "mail.test", 587), "starttls", ("me", "p@ss")],
        ),
        ("smtps://me:x@mail.test", [("FakeSmtpSsl", "mail.test", 465), ("me", "x")]),
    ],
)
def test_passwords_are_only_sent_encrypted(url, steps, monkeypatch) -> None:
    monkeypatch.setattr(FakeSmtp, "log", [])
    monkeypatch.setattr(mail.smtplib, "SMTP", FakeSmtp)
    monkeypatch.setattr(mail.smtplib, "SMTP_SSL", FakeSmtpSsl)
    smtp_mailer(url, "Synth KB <a@b.test>")("c@d.test", "Two\nlines", "Text")
    assert FakeSmtp.log == [*steps, "Two lines"]


def test_missing_or_wrong_settings_are_named(monkeypatch) -> None:
    monkeypatch.delenv("SMTP_URL", raising=False)
    with pytest.raises(RuntimeError, match="SMTP_URL"):
        mailer_from_env()
    with pytest.raises(RuntimeError, match="must look like"):
        smtp_mailer("mail.test:587", "a@b.test")
