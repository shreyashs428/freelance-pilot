from __future__ import annotations

import json
from typing import Any

import pytest
import respx

from app.errors import ProviderError
from app.providers.base import ChatMessage, TextDelta, ToolCall, ToolResult, ToolSpec, TurnComplete
from app.providers.gemini import BASE_URL, SKIP_SIGNATURE, GeminiProvider, sanitize_schema, to_gemini_contents, to_gemini_tools
from app.tools import REGISTRY


def test_sanitize_removes_unsupported_keywords_and_handles_nullable() -> None:
    schema = {
        "$schema": "http://json-schema.org/draft-07/schema#",
        "type": "object",
        "additionalProperties": False,
        "properties": {
            "dueDate": {"type": ["string", "null"], "pattern": r"^\d{4}$", "description": "d"},
            "priority": {"type": ["string", "null"], "enum": ["low", "high", None]},
            "tags": {"type": "array", "items": {"type": "string", "minLength": 1}, "maxItems": 5},
            "nested": {"type": "object", "properties": {"a": {"type": "integer", "minimum": 1}}, "required": ["a"], "additionalProperties": False},
        },
        "required": ["dueDate"],
    }
    out = sanitize_schema(schema)
    assert out == {
        "type": "object",
        "properties": {
            "dueDate": {"type": "string", "nullable": True, "description": "d"},
            "priority": {"type": "string", "nullable": True, "enum": ["low", "high"]},
            "tags": {"type": "array", "items": {"type": "string"}, "maxItems": 5},
            "nested": {"type": "object", "properties": {"a": {"type": "integer", "minimum": 1}}, "required": ["a"]},
        },
        "required": ["dueDate"],
    }


def _keys(obj: Any) -> set[str]:
    if isinstance(obj, dict):
        return set(obj) | set().union(*(_keys(v) for v in obj.values()))
    if isinstance(obj, list):
        return set().union(*(_keys(v) for v in obj)) if obj else set()
    return set()


def test_every_registry_schema_sanitises_cleanly() -> None:
    specs = [ToolSpec(t.name, t.description, t.parameters) for t in REGISTRY.values()]
    decls = to_gemini_tools(specs)[0]["functionDeclarations"]
    banned = {"additionalProperties", "$schema", "pattern", "minLength", "maxLength", "minProperties"}
    # property names can legitimately be anything, so only check schema keywords
    for d in decls:
        params = d.get("parameters")
        if params:
            for prop in params["properties"].values():
                assert not (_keys(prop) & banned), d["name"]
                assert not isinstance(prop.get("type"), list)
    assert "parameters" not in next(d for d in decls if d["name"] == "stop_timer")


def test_contents_mapping_with_function_calls_and_responses() -> None:
    contents = to_gemini_contents([
        ChatMessage("user", "q"),
        ChatMessage("assistant", "Looking", tool_calls=[ToolCall("c1", "get_task", {"taskId": "t"})]),
        ChatMessage("tool", tool_results=[ToolResult("c1", "get_task", '{"ok":true,"result":{"id":"t"}}'), ToolResult("c2", "x", '{"ok":false,"error":"no"}', True)]),
    ])
    assert contents[1] == {"role": "model", "parts": [{"text": "Looking"}, {"functionCall": {"name": "get_task", "args": {"taskId": "t"}, "id": "c1"}, "thoughtSignature": SKIP_SIGNATURE}]}
    assert contents[2]["role"] == "user"
    assert contents[2]["parts"][0] == {"functionResponse": {"name": "get_task", "id": "c1", "response": {"ok": True, "result": {"id": "t"}}}}
    assert contents[2]["parts"][1]["functionResponse"]["response"] == {"error": {"ok": False, "error": "no"}}


def test_native_parts_with_thought_signatures_are_replayed() -> None:
    native = [{"functionCall": {"name": "x", "args": {}}, "thoughtSignature": "real-sig"}]
    contents = to_gemini_contents([ChatMessage("user", "q"), ChatMessage("assistant", "", raw={"gemini": native})])
    assert contents[1] == {"role": "model", "parts": native}


def sse(*chunks: dict[str, Any]) -> bytes:
    return "".join(f"data: {json.dumps(c)}\r\n\r\n" for c in chunks).encode()


@respx.mock
async def test_stream_parses_text_and_function_calls() -> None:
    stream = sse(
        {"candidates": [{"content": {"role": "model", "parts": [{"text": "Checking "}]}}]},
        {"candidates": [{"content": {"role": "model", "parts": [{"text": "now."}, {"functionCall": {"name": "list_tasks", "args": {"due": "today"}}, "thoughtSignature": "sig1"}]}, "finishReason": "STOP"}],
         "usageMetadata": {"promptTokenCount": 40, "candidatesTokenCount": 9}},
    )
    route = respx.post(f"{BASE_URL}/gemini-3.5-flash:streamGenerateContent").respond(200, content=stream)
    provider = GeminiProvider("gem-key", "gemini-3.5-flash")
    chunks = [c async for c in provider.stream_turn("sys", [ChatMessage("user", "today?")], [ToolSpec("list_tasks", "d", REGISTRY["list_tasks"].parameters)])]
    assert [c.text for c in chunks if isinstance(c, TextDelta)] == ["Checking ", "now."]
    final = chunks[-1]
    assert isinstance(final, TurnComplete) and final.stop == "tool_use"
    call = final.message.tool_calls[0]
    assert call.name == "list_tasks" and call.input == {"due": "today"} and call.id.startswith("call_")
    assert final.message.raw["gemini"][-1]["thoughtSignature"] == "sig1"
    req = route.calls[0].request
    assert req.headers["x-goog-api-key"] == "gem-key" and req.url.params["alt"] == "sse"
    body = json.loads(req.content)
    assert body["systemInstruction"] == {"parts": [{"text": "sys"}]}
    assert "additionalProperties" not in json.dumps(body["tools"])
    assert final.usage.input_tokens == 40


@respx.mock
async def test_error_status_raises() -> None:
    respx.post(f"{BASE_URL}/m:streamGenerateContent").respond(503, json={"error": {"code": 503, "message": "overloaded"}})
    with pytest.raises(ProviderError, match="overloaded") as info:
        [c async for c in GeminiProvider("k", "m").stream_turn("s", [ChatMessage("user", "x")], [])]
    assert info.value.status == 503


@respx.mock
async def test_json_mode_sets_response_mime_type() -> None:
    route = respx.post(f"{BASE_URL}/m:generateContent").respond(200, json={"candidates": [{"content": {"parts": [{"text": "{\"subject\":\"Hi\"}"}]}}]})
    assert await GeminiProvider("k", "m").complete_json("s", "p") == '{"subject":"Hi"}'
    assert json.loads(route.calls[0].request.content)["generationConfig"]["responseMimeType"] == "application/json"
