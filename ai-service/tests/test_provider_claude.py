from __future__ import annotations

import json
from typing import Any

import anthropic
import httpx2
import pytest

from app.errors import ProviderError
from app.providers.base import ChatMessage, TextDelta, ToolCall, ToolResult, ToolSpec, TurnComplete
from app.providers.claude import ClaudeProvider, to_claude_messages, to_claude_tools

TOOLS = [ToolSpec("list_tasks", "List tasks", {"type": "object", "properties": {"due": {"type": "string"}}, "required": [], "additionalProperties": False})]


def sse(*events: dict[str, Any]) -> bytes:
    return "".join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n" for e in events).encode()


def message_start() -> dict[str, Any]:
    return {"type": "message_start", "message": {"id": "msg_1", "type": "message", "role": "assistant", "model": "claude-opus-5-5", "content": [],
                                                 "stop_reason": None, "stop_sequence": None, "usage": {"input_tokens": 12, "output_tokens": 1}}}


TOOL_STREAM = sse(
    message_start(),
    {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}},
    {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "Let me "}},
    {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "check."}},
    {"type": "content_block_stop", "index": 0},
    {"type": "content_block_start", "index": 1, "content_block": {"type": "tool_use", "id": "toolu_1", "name": "list_tasks", "input": {}}},
    {"type": "content_block_delta", "index": 1, "delta": {"type": "input_json_delta", "partial_json": "{\"due\": \"over"}},
    {"type": "content_block_delta", "index": 1, "delta": {"type": "input_json_delta", "partial_json": "due\"}"}},
    {"type": "content_block_stop", "index": 1},
    {"type": "message_delta", "delta": {"stop_reason": "tool_use", "stop_sequence": None}, "usage": {"output_tokens": 25}},
    {"type": "message_stop"},
)

REFUSAL_STREAM = sse(
    message_start(),
    {"type": "message_delta", "delta": {"stop_reason": "refusal", "stop_sequence": None}, "usage": {"output_tokens": 1}},
    {"type": "message_stop"},
)


def make_provider(responder, *, server_fallback: bool = True) -> tuple[ClaudeProvider, list[httpx2.Request]]:
    seen: list[httpx2.Request] = []

    def handler(request: httpx2.Request) -> httpx2.Response:
        seen.append(request)
        return responder(request)

    client = anthropic.AsyncAnthropic(api_key="test-key", max_retries=0, http_client=anthropic.DefaultAsyncHttpxClient(transport=httpx2.MockTransport(handler)))
    return ClaudeProvider("test-key", "claude-opus-5-5", client=client, server_fallback=server_fallback), seen


async def run_turn(provider: ClaudeProvider, messages: list[ChatMessage]) -> list[Any]:
    return [c async for c in provider.stream_turn("system prompt", messages, TOOLS)]


async def test_streams_text_and_parses_tool_use_through_the_sdk() -> None:
    provider, seen = make_provider(lambda r: httpx2.Response(200, content=TOOL_STREAM, headers={"content-type": "text/event-stream"}))
    chunks = await run_turn(provider, [ChatMessage("user", "what's overdue?")])
    assert [c.text for c in chunks if isinstance(c, TextDelta)] == ["Let me ", "check."]
    final = chunks[-1]
    assert isinstance(final, TurnComplete) and final.stop == "tool_use"
    assert final.message.content == "Let me check."
    assert final.message.tool_calls == [ToolCall("toolu_1", "list_tasks", {"due": "overdue"})]
    assert final.usage.input_tokens == 12 and final.usage.output_tokens == 25
    assert "claude" in final.message.raw  # native blocks kept for replay


async def test_request_follows_model_rules() -> None:
    provider, seen = make_provider(lambda r: httpx2.Response(200, content=TOOL_STREAM, headers={"content-type": "text/event-stream"}))
    await run_turn(provider, [ChatMessage("user", "hi")])
    body = json.loads(seen[0].content)
    assert body["model"] == "claude-opus-5-5" and body["max_tokens"] == 16000 and body["stream"] is True
    for forbidden in ("thinking", "temperature", "top_p", "top_k", "tool_choice"):
        assert forbidden not in body
    assert body["system"] == "system prompt"
    assert body["tools"][0]["input_schema"]["additionalProperties"] is False
    assert body["tools"][0]["eager_input_streaming"] is True
    assert body["fallbacks"] == "default"
    assert "server-side-fallback-2026-07-01" in seen[0].headers.get("anthropic-beta", "")
    assert body["messages"][-1]["role"] == "user"  # no assistant prefill


async def test_server_fallback_can_be_disabled() -> None:
    provider, seen = make_provider(lambda r: httpx2.Response(200, content=TOOL_STREAM, headers={"content-type": "text/event-stream"}), server_fallback=False)
    await run_turn(provider, [ChatMessage("user", "hi")])
    assert "fallbacks" not in json.loads(seen[0].content)
    assert "anthropic-beta" not in seen[0].headers


async def test_refusal_is_a_provider_failure() -> None:
    provider, _ = make_provider(lambda r: httpx2.Response(200, content=REFUSAL_STREAM, headers={"content-type": "text/event-stream"}))
    with pytest.raises(ProviderError, match="declined"):
        await run_turn(provider, [ChatMessage("user", "hi")])


@pytest.mark.parametrize("status,needle", [(401, "authentication"), (429, "rate limited"), (529, "API error 529"), (500, "API error 500")])
async def test_http_errors_map_to_provider_errors(status: int, needle: str) -> None:
    payload = {"type": "error", "error": {"type": "api_error", "message": "nope"}}
    provider, _ = make_provider(lambda r: httpx2.Response(status, json=payload))
    with pytest.raises(ProviderError, match=needle) as info:
        await run_turn(provider, [ChatMessage("user", "hi")])
    assert info.value.status == status


def test_tool_results_go_back_in_one_user_message_with_is_error() -> None:
    history = [
        ChatMessage("user", "overview please"),
        ChatMessage("assistant", "Checking.", tool_calls=[ToolCall("a", "list_tasks", {}), ToolCall("b", "get_task", {"taskId": "x"})]),
        ChatMessage("tool", tool_results=[ToolResult("a", "list_tasks", '{"ok":true}'), ToolResult("b", "get_task", '{"ok":false,"error":"Not found"}', is_error=True)]),
    ]
    out = to_claude_messages(history)
    assert [m["role"] for m in out] == ["user", "assistant", "user"]
    assert out[1]["content"] == [
        {"type": "text", "text": "Checking."},
        {"type": "tool_use", "id": "a", "name": "list_tasks", "input": {}},
        {"type": "tool_use", "id": "b", "name": "get_task", "input": {"taskId": "x"}},
    ]
    assert out[2]["content"] == [
        {"type": "tool_result", "tool_use_id": "a", "content": '{"ok":true}'},
        {"type": "tool_result", "tool_use_id": "b", "content": '{"ok":false,"error":"Not found"}', "is_error": True},
    ]


def test_native_assistant_content_is_replayed_unchanged() -> None:
    native = [{"type": "thinking", "thinking": "", "signature": "sig"}, {"type": "tool_use", "id": "a", "name": "x", "input": {}}]
    out = to_claude_messages([ChatMessage("user", "q"), ChatMessage("assistant", "", tool_calls=[ToolCall("a", "x", {})], raw={"claude": native})])
    assert out[1]["content"] is native


def test_tool_definitions_shape() -> None:
    assert to_claude_tools(TOOLS)[0] == {"name": "list_tasks", "description": "List tasks", "input_schema": TOOLS[0].parameters, "eager_input_streaming": True}
