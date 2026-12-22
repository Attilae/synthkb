"""Sending email over SMTP, which every provider offers."""

import os
import smtplib
import ssl
from collections.abc import Callable
from email.message import EmailMessage
from urllib.parse import unquote, urlsplit

TIMEOUT_SECONDS = 10

# Address, subject and plain text.
Mailer = Callable[[str, str, str], None]


def smtp_mailer(url: str, sender: str) -> Mailer:
    """`smtps://` is encrypted from the start; `smtp://` upgrades with STARTTLS."""
    parts = urlsplit(url)
    if parts.scheme not in ("smtp", "smtps") or not parts.hostname:
        raise RuntimeError("SMTP_URL must look like smtp://user:password@host:587")
    host, secure = parts.hostname, parts.scheme == "smtps"

    def connect() -> smtplib.SMTP:
        if secure:
            context = ssl.create_default_context()
            return smtplib.SMTP_SSL(
                host, parts.port or 465, timeout=TIMEOUT_SECONDS, context=context
            )
        return smtplib.SMTP(host, parts.port or 587, timeout=TIMEOUT_SECONDS)

    def send(to: str, subject: str, text: str) -> None:
        message = EmailMessage()
        message["From"] = sender
        message["To"] = to
        # A line break in a header is an error, and names come from users.
        message["Subject"] = " ".join(subject.split())
        message.set_content(text)
        with connect() as smtp:
            if parts.username:
                # Never send the password over an open connection.
                if not secure:
                    smtp.starttls(context=ssl.create_default_context())
                smtp.login(unquote(parts.username), unquote(parts.password or ""))
            smtp.send_message(message)

    return send


def mailer_from_env() -> Mailer:
    url, sender = os.environ.get("SMTP_URL"), os.environ.get("EMAIL_FROM")
    if not url or not sender:
        raise RuntimeError("SMTP_URL and EMAIL_FROM are not both set")
    return smtp_mailer(url, sender)
