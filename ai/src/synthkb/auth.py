"""Checks the short-lived token the web app signs for each call."""

import os
from typing import Annotated, Literal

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


def current_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
) -> User:
    secret = os.environ.get("AUTH_TOKEN_SECRET", "")
    if len(secret) < MIN_SECRET_LENGTH:
        raise RuntimeError(
            f"AUTH_TOKEN_SECRET must have at least {MIN_SECRET_LENGTH} characters"
        )
    try:
        claims = jwt.decode(
            credentials.credentials if credentials else "",
            secret,
            algorithms=["HS256"],
            audience=AUDIENCE,
            options={"require": ["exp", "aud", "sub"]},
        )
        return User(id=claims["sub"], role=claims.get("role"))
    except (jwt.InvalidTokenError, ValidationError):
        raise HTTPException(
            status_code=401,
            detail={"error": "invalid_token"},
            headers={"WWW-Authenticate": "Bearer"},
        ) from None


CurrentUser = Annotated[User, Depends(current_user)]


def visitor_or_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
) -> User | None:
    """For public routes that show signed-in users more. A bad token is refused."""
    return None if credentials is None else current_user(credentials)


MaybeUser = Annotated[User | None, Depends(visitor_or_user)]


def current_admin(user: CurrentUser) -> User:
    if user.role != "admin":
        raise HTTPException(status_code=403, detail={"error": "admin_only"})
    return user


CurrentAdmin = Annotated[User, Depends(current_admin)]
