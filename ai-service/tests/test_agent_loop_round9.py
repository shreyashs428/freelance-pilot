"""Round 9 (bug fixes 4/10): the agent loop, provider streams and tool-argument validation."""

from __future__ import annotations

import json
from typing import Any

import pytest
import respx

from app.agent import Agent, HistoryItem
from app.errors import ProviderError
from app.providers.base import ChatMessage, TextDelta, TurnComplete, Usage
from app.providers.gemini import BASE_URL, GeminiProvider
from app.providers.groq import GROQ_URL, GroqProvider, ToolCallAccumulator
from app.tools.registry import REGISTRY, get_tool, validate_input
from tests.conftest import FakeProvider, collect, text_turn, tool_turn, types

TASK = {"id": "t1", "title": "Draft proposal", "status": "todo", "priority": "high", "dueDate": "2026-12-18", "subtaskCount": 0}


def user(text: str) -> list[HistoryItem]:
    return [HistoryItem("user", text)]


def text_of(events: list[dict[str, Any]]) -> str:
    return "".join(e["delta"] for e in events if e["type"] == "text")


def sse(*chunks: Any) -> bytes:
    return "".join(f"data: {c if isinstance(c, str) else json.dumps(c)}\n\n" for c in chunks).encode()


# --------------------------------------------------------------------------- cut off at the length limit

async def test_cut_off_turn_with_no_text_says_so_instead_of_an_empty_answer(ctx) -> None:
    # e.g. a long email being written into a tool call when the output limit hit: no text, tool call dropped.
    cut = [TurnComplete(ChatMessage("assistant", ""), "max_tokens", Usage(10, 8000))]
    events = await collect(Agent(providers=[FakeProvider("claude", [cut])], ctx=ctx).run(user("write a long proposal template")))
    assert types(events) == ["start", "text", "run", "done"]
    note = text_of(events)
    assert note.startswith("_I hit the length limit") and "continue" in note


async def test_cut_off_turn_keeps_the_partial_text_and_appends_a_note(ctx) -> None:
    cut = [TextDelta("Here is the first half"), TurnComplete(ChatMessage("assistant", "Here is the first half"), "max_tokens", Usage(10, 8000))]
    events = await collect(Agent(providers=[FakeProvider("claude", [cut])], ctx=ctx).run(user("long answer please")))
    text = text_of(events)
    assert text.startswith("Here is the first half\n\n_I hit the length limit")


# --------------------------------------------------------------------------- failures after a write

async def test_failure_after_a_write_does_not_invite_a_blind_retry(ctx, backend_mock) -> None:
    backend_mock.post("/tasks").respond(201, json=TASK)
    p = FakeProvider("claude", [tool_turn(("c1", "create_task", {"title": "Draft proposal"})),
                                [TextDelta("Created it, and now"), ProviderError("claude", "connection reset")]])
    events = await collect(Agent(providers=[p], ctx=ctx).run(user("create a task to draft the proposal")))
    error = next(e for e in events if e["type"] == "error")
    assert "already made are saved" in error["message"] and "continue" in error["message"]
    assert "try again" not in error["message"].lower()


async def test_failure_after_an_approved_action_mentions_the_saved_change(ctx, backend_mock) -> None:
    from app.agent import ActionDecision, PendingAction

    backend_mock.get("/tasks/t1").respond(200, json=TASK)
    backend_mock.delete("/tasks/t1").respond(200, json={"ok": True})
    a = FakeProvider("claude", [ProviderError("claude", "overloaded", status=529)])
    events = await collect(Agent(providers=[a], ctx=ctx).run(user("delete it"), PendingAction("act", "delete_task", {"taskId": "t1"}),
                                                              ActionDecision("act", True)))
    assert events[1]["type"] == "tool_result" and events[1]["ok"] is True
    error = next(e for e in events if e["type"] == "error")
    assert "unavailable" in error["message"] and "saved" in error["message"]


async def test_failure_without_writes_still_suggests_trying_again(ctx) -> None:
    p = FakeProvider("claude", [[TextDelta("Partial"), ProviderError("claude", "reset")]])
    events = await collect(Agent(providers=[p], ctx=ctx).run(user("hi")))
    assert next(e for e in events if e["type"] == "error")["message"].endswith("Please try again.")


# --------------------------------------------------------------------------- streams that end early

@respx.mock
async def test_groq_stream_closed_without_finish_reason_is_a_failure_not_an_answer() -> None:
    # The connection closed cleanly after part of a tool call whose arguments happen to parse.
    stream = sse({"choices": [{"index": 0, "delta": {"content": "Creating it"}, "finish_reason": None}]},
                 {"choices": [{"index": 0, "delta": {"tool_calls": [{"index": 0, "id": "c", "function": {"name": "create_task", "arguments": "{\"title\": \"Wri\"}"}}]}, "finish_reason": None}]})
    respx.post(GROQ_URL).respond(200, content=stream)
    with pytest.raises(ProviderError, match="ended before"):
        [c async for c in GroqProvider("gk", "m").stream_turn("s", [ChatMessage("user", "x")], [])]


@respx.mock
async def test_gemini_stream_closed_without_finish_reason_is_a_failure() -> None:
    stream = sse({"candidates": [{"content": {"role": "model", "parts": [{"text": "The answer is"}]}}]})
    respx.post(f"{BASE_URL}/m:streamGenerateContent").respond(200, content=stream)
    with pytest.raises(ProviderError, match="ended before"):
        [c async for c in GeminiProvider("k", "m").stream_turn("s", [ChatMessage("user", "x")], [])]


@respx.mock
async def test_early_close_before_any_text_falls_back_to_the_next_provider(ctx) -> None:
    respx.post(GROQ_URL).respond(200, content=sse(
        {"choices": [{"index": 0, "delta": {"tool_calls": [{"index": 0, "id": "c", "function": {"name": "create_task", "arguments": "{\"title\": \"x\"}"}}]}, "finish_reason": None}]}))
    groq = GroqProvider("gk", "m")
    second = FakeProvider("gemini", [text_turn("From Gemini.")])
    events = await collect(Agent(providers=[groq, second], ctx=ctx).run(user("hello there")))
    assert "tool_call" not in types(events)
    assert text_of(events) == "From Gemini."
    await groq.aclose()


# --------------------------------------------------------------------------- argument validation

def test_ids_dates_and_times_with_a_trailing_newline_are_refused() -> None:
    assert validate_input(get_tool("get_task"), {"taskId": "t1\n"})
    assert validate_input(get_tool("delete_task"), {"taskId": "6f1c0e7a-1b2c-4d3e-8f90-1234567890ab\n"})
    assert validate_input(get_tool("log_time"), {"minutes": 30, "date": "2026-12-18\n"})
    assert validate_input(get_tool("log_time"), {"minutes": 30, "startTime": "09:30\n"})
    assert validate_input(get_tool("log_time"), {"minutes": 30, "date": "2026-12-18", "startTime": "09:30"}) == []


def test_non_finite_numbers_from_lenient_json_are_refused() -> None:
    args = ToolCallAccumulator()
    args.add([{"index": 0, "id": "c", "function": {"name": "create_prospect", "arguments": '{"name": "Acme", "value": NaN}'}}])
    call = args.result()[0]
    problems = validate_input(get_tool("create_prospect"), call.input)
    assert problems and "value" in problems[0]
    assert validate_input(get_tool("create_prospect"), {"name": "Acme", "value": float("inf")})
    assert validate_input(get_tool("create_prospect"), {"name": "Acme", "value": 1200.5}) == []


async def test_a_newline_id_never_reaches_the_backend(ctx, backend_mock) -> None:
    route = backend_mock.get(url__regex=r".*/tasks/.*").respond(200, json=TASK)
    p = FakeProvider("claude", [tool_turn(("c1", "get_task", {"taskId": "t1\n"})), text_turn("Sorry.")])
    events = await collect(Agent(providers=[p], ctx=ctx).run(user("open the task")))
    result = next(e for e in events if e["type"] == "tool_result")
    assert result["ok"] is False and "invalid format" in result["summary"]
    assert not route.called


def test_every_schema_pattern_is_anchored_at_the_true_end() -> None:
    from app.tools.validation import _pattern

    for tool in REGISTRY.values():
        for pattern in _patterns(tool.parameters):
            assert "$" not in _pattern(pattern).pattern.replace("\\$", ""), (tool.name, pattern)


def _patterns(schema: Any) -> list[str]:
    out: list[str] = []
    if isinstance(schema, dict):
        if isinstance(schema.get("pattern"), str):
            out.append(schema["pattern"])
        for v in schema.values():
            out.extend(_patterns(v))
    elif isinstance(schema, list):
        for v in schema:
            out.extend(_patterns(v))
    return out


