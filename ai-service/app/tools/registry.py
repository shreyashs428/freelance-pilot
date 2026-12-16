"""Lookup, validation and safe execution of tools."""

from __future__ import annotations

import asyncio
import logging
import time
from typing import Any

from ..errors import BackendError, SessionExpiredError
from ..providers.base import ToolSpec
from .base import Tool, ToolContext, ToolOutcome
from .definitions import build_tools
from .validation import validate

log = logging.getLogger("ai.tools")

REGISTRY: dict[str, Tool] = {t.name: t for t in build_tools()}


def get_tool(name: str) -> Tool | None:
    return REGISTRY.get(name)


def tool_specs() -> list[ToolSpec]:
    return [ToolSpec(t.name, t.description, t.parameters) for t in REGISTRY.values()]


def validate_input(tool: Tool, args: Any) -> list[str]:
    if not isinstance(args, dict):
        return ["input must be a JSON object"]
    return validate(args, tool.parameters)


def _join(nouns: list[str]) -> str:
    if len(nouns) == 1:
        return nouns[0]
    return ", ".join(nouns[:-1]) + " and " + nouns[-1]


def status_for_batch(names: list[str]) -> str:
    """One short progress line for a batch of tool calls."""
    tools = [REGISTRY[n] for n in names if n in REGISTRY]
    if not tools:
        return "Working on it…"
    statuses = list(dict.fromkeys(t.status for t in tools))
    if len(statuses) == 1:
        return statuses[0]
    nouns = list(dict.fromkeys(t.noun for t in tools))[:3]
    if all(t.kind == "read" for t in tools):
        return f"Looking at {_join(nouns)}…"
    return f"Working on {_join(nouns)}…"


async def execute_tool(ctx: ToolContext, name: str, args: Any, *, timeout: float = 15.0) -> ToolOutcome:
    """Run a tool and always return an outcome (never raises for expected failures)."""
    tool = get_tool(name)
    if tool is None:
        return ToolOutcome(False, f"Unknown tool '{name}'.")
    problems = validate_input(tool, args)
    if problems:
        return ToolOutcome(False, "Invalid input: " + "; ".join(problems[:5]))
    started = time.perf_counter()
    try:
        outcome = await asyncio.wait_for(tool.handler(ctx, dict(args)), timeout=timeout)
    except SessionExpiredError as exc:
        return ToolOutcome(False, exc.message, session_expired=True)
    except BackendError as exc:
        prefix = "Not found" if exc.status == 404 else ("Rejected" if 400 <= exc.status < 500 else "Server error")
        return ToolOutcome(False, f"{prefix}: {exc.message}")
    except asyncio.TimeoutError:
        return ToolOutcome(False, f"{name} timed out after {timeout:.0f}s.")
    except asyncio.CancelledError:
        raise
    except Exception:  # noqa: BLE001 - a tool bug must not kill the stream
        log.exception("tool %s crashed", name)
        return ToolOutcome(False, f"Internal error while running {name}.")
    log.info("tool %s ok=%s in %.0fms", name, outcome.ok, (time.perf_counter() - started) * 1000)
    return outcome


async def confirmation_summary(ctx: ToolContext, tool: Tool, args: dict[str, Any], *, timeout: float = 15.0) -> str:
    """Readable question for a gated tool. Raises BackendError when the target does not exist."""
    if tool.confirm_summary is None:
        return f"Run {tool.name}?"
    return await asyncio.wait_for(tool.confirm_summary(ctx, args), timeout=timeout)
