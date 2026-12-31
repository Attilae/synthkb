"""How much assistants may use the MCP tools at /mcp, and what is logged about it."""

import logging
import time
from collections.abc import Callable
from datetime import timedelta
from typing import Any

from anyio import to_thread
from mcp.server.context import CallNext, HandlerResult, ServerRequestContext
from mcp.types import CallToolResult, TextContent
from sqlalchemy import Engine, delete, func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from synthkb.models import AssistantCall, ExpenseKind
from synthkb.spending import LimitReached, reserve

# In any 24 hours, for all assistants of one person together.
DAILY_CALLS = 200
DAILY_SEARCHES = 100
PERIOD = timedelta(days=1)
SEARCH = "search_manuals"
TOOLS = frozenset({"find_items", "get_specs", SEARCH, "check_rack"})

logger = logging.getLogger(__name__)


def count_call(engine: Engine, user_id: str, tool: str) -> str | None:
    """Count a call before it runs, or say why it may not. A refused one is free."""
    with Session(engine) as session:
        # One at a time per person, so that calls at once cannot pass the limit.
        session.execute(
            select(
                func.pg_advisory_xact_lock(
                    func.hashtextextended(f"assistant:{user_id}", 0)
                )
            )
        )
        calls, searches = session.execute(
            select(
                func.count(), func.count().filter(AssistantCall.tool == SEARCH)
            ).where(
                AssistantCall.user_id == user_id,
                AssistantCall.created_at > func.now() - PERIOD,
            )
        ).one()
        if calls >= DAILY_CALLS:
            return refusal(f"{DAILY_CALLS} calls", "")
        if tool == SEARCH and searches >= DAILY_SEARCHES:
            return refusal(f"{DAILY_SEARCHES} searches", " The other tools still work.")
        session.add(AssistantCall(user_id=user_id, tool=tool))
        session.commit()
    return None


def refusal(limit: str, more: str) -> str:
    return (
        f"This person has used all {limit} that Synth KB allows in 24 hours."
        f" Tell them, and don't try again now.{more}"
    )


def tool_error(text: str) -> dict[str, Any]:
    """Unlike an error of the protocol, the model of the assistant reads this."""
    return CallToolResult(
        content=[TextContent(type="text", text=text)], is_error=True
    ).model_dump(mode="json", by_alias=True, exclude_none=True)


def may_embed(engine: Engine) -> bool:
    """Pay for the vector of one question, unless the daily limit is reached."""
    with Session(engine) as session:
        try:
            reserve(session, ExpenseKind.ASSISTANT_SEARCH)
        except LimitReached:
            logger.warning("the daily spending limit is reached: search matches words")
            return False
        session.commit()
    return True


def forget_calls(engine: Engine) -> None:
    """Delete the calls that no longer count towards a limit."""
    with Session(engine) as session:
        session.execute(
            delete(AssistantCall).where(AssistantCall.created_at <= func.now() - PERIOD)
        )
        session.commit()


def limit_calls(engine: Engine) -> Callable[..., Any]:
    """Middleware for the MCP server. `request.state.user_id` says who is calling."""

    async def middleware(
        ctx: ServerRequestContext[Any, Any], call_next: CallNext
    ) -> HandlerResult:
        if ctx.method != "tools/call":
            return await call_next(ctx)
        name = (ctx.params or {}).get("name")
        # Anything else is text of the caller, which is neither saved nor logged.
        tool = name if name in TOOLS else "unknown"
        started, outcome = time.monotonic(), "failed"
        try:
            user_id = ctx.request.state.user_id
            try:
                refused = await to_thread.run_sync(count_call, engine, user_id, tool)
            except SQLAlchemyError as exc:
                # Its message holds the id of the person.
                logger.error("could not count a call: %s", type(exc).__name__)
                return tool_error("Synth KB is not available right now.")
            if refused:
                outcome = "limit"
                return tool_error(refused)
            result = await call_next(ctx)
            if not (isinstance(result, dict) and result.get("isError")):
                outcome = "ok"
            return result
        finally:
            took = round((time.monotonic() - started) * 1000)
            logger.info("assistant used %s: %s in %s ms", tool, outcome, took)

    return middleware
