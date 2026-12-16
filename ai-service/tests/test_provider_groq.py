from __future__ import annotations

import json
from typing import Any

import httpx
import pytest
import respx

from app.errors import ProviderError
from app.providers.base import ChatMessage, TextDelta, ToolCall, ToolResult, ToolSpec, TurnComplete
from app.providers.groq import GROQ_URL, GroqProvider, ToolCallAccumulator, to_openai_messages

TOOLS = [ToolSpec("create_task", "Create", {"type": "object", "properties": {"title": {"type": "string"}}, "required": ["title"], "additionalProperties": False})]


def sse(*chunks: Any) -> bytes:
    lines = [f"data: {c if isinstance(c, str) else json.dumps(c)}\n\n" for c in chunks]
    return "".join(lines).encode()


def delta(**d: Any) -> dict[str, Any]:
    return {"choices": [{"index": 0, "delta": d, "finish_reason": None}]}


TOOL_STREAM = sse(
    delta(role="assistant", content="Sure, "),
    delta(content="adding both."),
    delta(tool_calls=[{"index": 0, "id": "call_a", "type": "function", "function": {"name": "create_task", "arguments": ""}}]),
    delta(tool_calls=[{"index": 0, "function": {"arguments": "{\"title\": \"Wri"}}]),
    delta(tool_calls=[{"index": 1, "id": "call_b", "type": "function", "function": {"name": "create_task", "arguments": "{\"title\""}}]),
    delta(tool_calls=[{"index": 0, "function": {"arguments": "te spec\"}"}}]),
    delta(tool_calls=[{"index": 1, "function": {"arguments": ": \"Send invoice\"}"}}]),
    {"choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}], "x_groq": {"usage": {"prompt_tokens": 50, "completion_tokens": 20}}},
    "[DONE]",
)


@respx.mock
async def test_streamed_tool_call_fragments_are_accumulated_by_index() -> None:
    route = respx.post(GROQ_URL).respond(200, content=TOOL_STREAM, headers={"content-type": "text/event-stream"})
    provider = GroqProvider("gk", "openai/gpt-oss-120b")
    chunks = [c async for c in provider.stream_turn("sys", [ChatMessage("user", "add two tasks")], TOOLS)]
    assert [c.text for c in chunks if isinstance(c, TextDelta)] == ["Sure, ", "adding both."]
    final = chunks[-1]
    assert isinstance(final, TurnComplete) and final.stop == "tool_use"
    assert final.message.tool_calls == [
        ToolCall("call_a", "create_task", {"title": "Write spec"}),
        ToolCall("call_b", "create_task", {"title": "Send invoice"}),
    ]
    assert final.usage.input_tokens == 50 and final.usage.output_tokens == 20
    body = json.loads(route.calls[0].request.content)
    assert body["stream"] is True and body["model"] == "openai/gpt-oss-120b" and body["tool_choice"] == "auto"
    assert body["tools"][0]["type"] == "function" and body["messages"][0] == {"role": "system", "content": "sys"}
    assert route.calls[0].request.headers["Authorization"] == "Bearer gk"
    await provider.aclose()


@respx.mock
async def test_http_error_raises_provider_error_with_status() -> None:
    respx.post(GROQ_URL).respond(429, json={"error": {"message": "Rate limit reached", "type": "tokens"}})
    provider = GroqProvider("gk", "m")
    with pytest.raises(ProviderError, match="Rate limit") as info:
        [c async for c in provider.stream_turn("sys", [ChatMessage("user", "hi")], TOOLS)]
    assert info.value.status == 429


@respx.mock
async def test_length_finish_drops_tool_calls() -> None:
    stream = sse(delta(tool_calls=[{"index": 0, "id": "c", "function": {"name": "create_task", "arguments": "{\"ti"}}]),
                 {"choices": [{"index": 0, "delta": {}, "finish_reason": "length"}]}, "[DONE]")
    respx.post(GROQ_URL).respond(200, content=stream)
    final = [c async for c in GroqProvider("gk", "m").stream_turn("s", [ChatMessage("user", "x")], TOOLS)][-1]
    assert final.stop == "max_tokens" and final.message.tool_calls == []


@respx.mock
async def test_json_mode_uses_response_format() -> None:
    route = respx.post(GROQ_URL).respond(200, json={"choices": [{"message": {"content": "{\"a\": 1}"}}], "usage": {}})
    text = await GroqProvider("gk", "m").complete_json("sys", "give json")
    assert text == '{"a": 1}'
    body = json.loads(route.calls[0].request.content)
    assert body["response_format"] == {"type": "json_object"} and "stream" not in body


def test_invalid_argument_json_is_flagged() -> None:
    acc = ToolCallAccumulator()
    acc.add([{"index": 0, "id": "c", "function": {"name": "create_task", "arguments": "{not json"}}])
    assert "__invalid_json__" in acc.result()[0].input


def test_message_mapping_for_tool_turns() -> None:
    out = to_openai_messages("sys", [
        ChatMessage("user", "q"),
        ChatMessage("assistant", "", tool_calls=[ToolCall("c1", "create_task", {"title": "A"})]),
        ChatMessage("tool", tool_results=[ToolResult("c1", "create_task", '{"ok":true}')]),
    ])
    assert out[2] == {"role": "assistant", "content": None, "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "create_task", "arguments": '{"title": "A"}'}}]}
    assert out[3] == {"role": "tool", "tool_call_id": "c1", "content": '{"ok":true}'}
