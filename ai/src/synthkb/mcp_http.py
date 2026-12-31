"""The MCP tools at /mcp of the API, for assistants of people with an account.

Only the web app can reach this. It checks the token of the assistant, and then calls
with one of ours, like for every other route.
"""

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from functools import partial

from fastapi import FastAPI, HTTPException
from fastapi.responses import JSONResponse
from mcp.server.transport_security import TransportSecuritySettings
from starlette.requests import Request
from starlette.routing import Route
from starlette.types import ASGIApp, Receive, Scope, Send

from synthkb.assistants import limit_calls, may_embed
from synthkb.auth import bearer, current_user
from synthkb.database import get_engine
from synthkb.embed import embedders_from_env
from synthkb.mcp_server import create_server

logger = logging.getLogger(__name__)

# Fewer than over stdio: these passages leave for the assistant of anyone we let in.
MAX_PASSAGES = 8


class SignedIn:
    """Refuses everyone without a token of an account, visitors included."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        app = self.app
        try:
            request = Request(scope)
            # limit_calls reads it from the same scope.
            request.state.user_id = current_user(await bearer(request)).id
        except HTTPException as exc:
            app = JSONResponse({"detail": exc.detail}, exc.status_code, exc.headers)
        await app(scope, receive, send)


@asynccontextmanager
async def serve_mcp(app: FastAPI) -> AsyncIterator[None]:
    """The lifespan of the API. The tools exist for as long as it runs."""
    # The same override as in the routes, so that tests can fake it.
    embedders = app.dependency_overrides.get(embedders_from_env, embedders_from_env)
    try:
        found = embedders()
    except RuntimeError as exc:
        logger.warning("MCP search will only match words: %s", exc)
        found = {}
    engine = get_engine()
    server = create_server(
        engine,
        found,
        max_passages=MAX_PASSAGES,
        may_embed=partial(may_embed, engine),
        middleware=[limit_calls(engine)],
    )
    tools = server.streamable_http_app(
        # Each request stands alone, so a deploy or a second replica cuts nobody off.
        stateless_http=True,
        json_response=True,
        # The check of the Host header protects servers without sign-in from web pages.
        transport_security=TransportSecuritySettings(
            enable_dns_rebinding_protection=False
        ),
    )
    route = Route("/mcp", SignedIn(tools))
    app.router.routes.append(route)
    try:
        async with server.session_manager.run():
            yield
    finally:
        app.router.routes.remove(route)
