"""Checks the short-lived token the web app signs for each call."""

import os
from typing import Annotated, Any, Literal

import jwt
from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field, ValidationError

AUDIENCE = "synthkb-ai"
MIN_SECRET_LENGTH = 32

bearer = HTTPBearer(auto_error=False)


class User(BaseModel):
    id: str = Field(min_length=1)
    role: Literal["user", "admin"]


class Visitor(BaseModel):
    """Someone without an account, who may only ask and read their own answers.

    Not a role of User: every route for signed-in people would then let them in.
    """

    # The prefix keeps these ids apart from those of accounts.
    id: str = Field(pattern=r"^visitor:[0-9a-f-]{36}$")
    role: Literal["visitor"]
    # A keyed hash; the address itself never gets here.
    address: str = Field(min_length=32, max_length=64)


Credentials = Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]


def token_claims(credentials: HTTPAuthorizationCredentials | None) -> dict[str, Any]:
    secret = os.environ.get("AUTH_TOKEN_SECRET", "")
    if len(secret) < MIN_SECRET_LENGTH:
        raise RuntimeError(
            f"AUTH_TOKEN_SECRET must have at least {MIN_SECRET_LENGTH} characters"
        )
    try:
        return jwt.decode(
            credentials.credentials if credentials else "",
            secret,
            algorithms=["HS256"],
            audience=AUDIENCE,
            options={"require": ["exp", "aud", "sub"]},
        )
    except jwt.InvalidTokenError:
        raise invalid_token() from None


def invalid_token() -> HTTPException:
    return HTTPException(
        status_code=401,
        detail={"error": "invalid_token"},
        headers={"WWW-Authenticate": "Bearer"},
    )


def current_user(credentials: Credentials) -> User:
    claims = token_claims(credentials)
    try:
        return User(id=claims["sub"], role=claims.get("role"))
    except ValidationError:
        raise invalid_token() from None


CurrentUser = Annotated[User, Depends(current_user)]


def current_asker(credentials: Credentials) -> User | Visitor:
    """Only for questions and answers."""
    claims = token_claims(credentials)
    if claims.get("role") != "visitor":
        return current_user(credentials)
    try:
        return Visitor(id=claims["sub"], role="visitor", address=claims.get("address"))
    except ValidationError:
        raise invalid_token() from None


CurrentAsker = Annotated[User | Visitor, Depends(current_asker)]


def maybe_user(credentials: Credentials) -> User | None:
    """For public routes that show signed-in users more. A bad token is refused."""
    return None if credentials is None else current_user(credentials)


MaybeUser = Annotated[User | None, Depends(maybe_user)]


def current_admin(user: CurrentUser) -> User:
    if user.role != "admin":
        raise HTTPException(status_code=403, detail={"error": "admin_only"})
    return user


CurrentAdmin = Annotated[User, Depends(current_admin)]
