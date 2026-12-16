"""Google Gemini adapter (REST `streamGenerateContent` with function calling)."""

from __future__ import annotations

import copy
import json
import logging
import time
import uuid
from typing import Any, AsyncIterator

import httpx

from ..errors import ProviderError
from .base import ChatMessage, Provider, StreamChunk, TextDelta, ToolCall, ToolSpec, TurnComplete, Usage
from .groq import iter_sse_data

log = logging.getLogger("ai.provider.gemini")

BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models"
#: Documented placeholder for function-call parts that did not come from Gemini itself
#: (Gemini 3 otherwise requires the original thought signature on replayed calls).
SKIP_SIGNATURE = "skip_thought_signature_validator"

_ALLOWED_KEYS = {"type", "description", "properties", "required", "items", "enum", "nullable", "minimum", "maximum", "minItems", "maxItems", "format"}
_ALLOWED_FORMATS = {"enum", "date-time"}


def sanitize_schema(schema: Any) -> Any:
    """Reduce a JSON schema to the OpenAPI subset Gemini accepts.

    Drops `additionalProperties`, `$schema`, `pattern`, `minLength`, ...; turns
    `type: ["string", "null"]` into `type: "string", nullable: true`; removes `null` from enums.
    """
    if isinstance(schema, list):
        return [sanitize_schema(s) for s in schema]
    if not isinstance(schema, dict):
        return schema
    out: dict[str, Any] = {}
    typ = schema.get("type")
    if isinstance(typ, list):
        non_null = [t for t in typ if t != "null"]
        out["type"] = non_null[0] if non_null else "string"
        if "null" in typ:
            out["nullable"] = True
    elif typ is not None:
        out["type"] = typ
    for key, value in schema.items():
        if key == "type" or key not in _ALLOWED_KEYS:
            continue
        if key == "properties":
            out["properties"] = {k: sanitize_schema(v) for k, v in value.items()}
        elif key == "items":
            out["items"] = sanitize_schema(value)
        elif key == "enum":
            vals = [v for v in value if v is not None]
            if vals:
                out["enum"] = [str(v) for v in vals]
        elif key == "format":
            if value in _ALLOWED_FORMATS:
                out["format"] = value
        elif key == "required":
            if value:
                out["required"] = list(value)
        else:
            out[key] = copy.deepcopy(value)
    if out.get("type") == "object" and not out.get("properties"):
        out.pop("required", None)
    return out


def to_gemini_tools(tools: list[ToolSpec]) -> list[dict[str, Any]]:
    decls: list[dict[str, Any]] = []
    for t in tools:
        decl: dict[str, Any] = {"name": t.name, "description": t.description}
        params = sanitize_schema(t.parameters)
        if params.get("properties"):
            decl["parameters"] = params
        decls.append(decl)
    return [{"functionDeclarations": decls}]


def _response_obj(content: str, is_error: bool) -> dict[str, Any]:
    try:
        parsed = json.loads(content)
    except ValueError:
        parsed = content
    if is_error:
        return {"error": parsed}
    return parsed if isinstance(parsed, dict) else {"result": parsed}


def to_gemini_contents(messages: list[ChatMessage]) -> list[dict[str, Any]]:
    contents: list[dict[str, Any]] = []
    for m in messages:
        if m.role == "user":
            contents.append({"role": "user", "parts": [{"text": m.content}]})
        elif m.role == "assistant":
            raw = m.raw.get("gemini")
            if raw is not None:
                contents.append({"role": "model", "parts": raw})
                continue
            parts: list[dict[str, Any]] = []
            if m.content:
                parts.append({"text": m.content})
            for tc in m.tool_calls:
                parts.append({"functionCall": {"name": tc.name, "args": tc.input, "id": tc.id}, "thoughtSignature": SKIP_SIGNATURE})
            if parts:
                contents.append({"role": "model", "parts": parts})
        elif m.role == "tool":
            contents.append(
                {
                    "role": "user",
                    "parts": [
                        {"functionResponse": {"name": r.name, "id": r.tool_call_id, "response": _response_obj(r.content, r.is_error)}}
                        for r in m.tool_results
                    ],
                }
            )
    return contents


class GeminiProvider(Provider):
    name = "gemini"
    label = "Gemini"

    def __init__(self, api_key: str, model: str, *, timeout: float = 120.0, http: httpx.AsyncClient | None = None) -> None:
        self.model = model
        self._key = api_key
        self._timeout = timeout
        self._http = http
        self._owns_http = http is None

    def _client(self) -> httpx.AsyncClient:
        if self._http is None:
            self._http = httpx.AsyncClient(timeout=httpx.Timeout(self._timeout, connect=10.0))
        return self._http

    def _headers(self) -> dict[str, str]:
        return {"x-goog-api-key": self._key, "Content-Type": "application/json"}

    async def _raise_for_status(self, response: httpx.Response) -> None:
        if response.status_code < 400:
            return
        body = (await response.aread()).decode("utf-8", "replace")
        try:
            data = json.loads(body)
            if isinstance(data, list):
                data = data[0]
            detail = data.get("error", {}).get("message") or body[:200]
        except (ValueError, AttributeError, IndexError):
            detail = body[:200]
        raise ProviderError("gemini", f"HTTP {response.status_code}: {detail}", status=response.status_code)

    async def stream_turn(self, system: str, messages: list[ChatMessage], tools: list[ToolSpec]) -> AsyncIterator[StreamChunk]:
        body: dict[str, Any] = {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": to_gemini_contents(messages),
            "generationConfig": {"maxOutputTokens": 8192},
        }
        if tools:
            body["tools"] = to_gemini_tools(tools)
            body["toolConfig"] = {"functionCallingConfig": {"mode": "AUTO"}}
        url = f"{BASE_URL}/{self.model}:streamGenerateContent"
        started = time.perf_counter()
        text_parts: list[str] = []
        raw_parts: list[dict[str, Any]] = []
        calls: list[ToolCall] = []
        finish: str | None = None
        usage = Usage()
        try:
            async with self._client().stream("POST", url, params={"alt": "sse"}, json=body, headers=self._headers()) as response:
                await self._raise_for_status(response)
                async for data in iter_sse_data(response):
                    try:
                        chunk = json.loads(data)
                    except ValueError:
                        continue
                    if chunk.get("error"):
                        raise ProviderError("gemini", str(chunk["error"].get("message", "stream error")))
                    u = chunk.get("usageMetadata")
                    if u:
                        usage = Usage(int(u.get("promptTokenCount") or 0), int(u.get("candidatesTokenCount") or 0))
                    feedback = chunk.get("promptFeedback") or {}
                    if feedback.get("blockReason"):
                        raise ProviderError("gemini", f"prompt blocked ({feedback['blockReason']})")
                    for cand in chunk.get("candidates") or []:
                        for part in (cand.get("content") or {}).get("parts") or []:
                            raw_parts.append(part)  # replayed verbatim (keeps thought signatures)
                            if part.get("thought"):
                                continue
                            if "text" in part and part["text"]:
                                text_parts.append(part["text"])
                                yield TextDelta(part["text"])
                            fc = part.get("functionCall")
                            if fc:
                                call_id = fc.get("id") or f"call_{uuid.uuid4().hex[:12]}"
                                fc["id"] = call_id
                                calls.append(ToolCall(id=call_id, name=fc.get("name", ""), input=dict(fc.get("args") or {})))
                        if cand.get("finishReason"):
                            finish = cand["finishReason"]
        except ProviderError:
            raise
        except httpx.TimeoutException as exc:
            raise ProviderError("gemini", "timed out") from exc
        except httpx.HTTPError as exc:
            raise ProviderError("gemini", f"connection failed ({type(exc).__name__})") from exc

        if finish is None:
            # Closed early without a finishReason: never present a cut-off answer or run a half-streamed call.
            raise ProviderError("gemini", "the stream ended before the model finished")
        log.info("gemini model=%s finish=%s in=%s out=%s latency=%.0fms", self.model, finish, usage.input_tokens, usage.output_tokens, (time.perf_counter() - started) * 1000)
        if finish in ("SAFETY", "RECITATION", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "MALFORMED_FUNCTION_CALL") and not text_parts and not calls:
            raise ProviderError("gemini", f"generation stopped ({finish})")
        message = ChatMessage(role="assistant", content="".join(text_parts), tool_calls=calls, raw={"gemini": raw_parts})
        if finish == "MAX_TOKENS":
            message.tool_calls = []
            yield TurnComplete(message, "max_tokens", usage)
            return
        yield TurnComplete(message, "tool_use" if calls else "end", usage)

    async def complete_json(self, system: str, prompt: str) -> str:
        body = {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {"responseMimeType": "application/json", "maxOutputTokens": 4096},
        }
        url = f"{BASE_URL}/{self.model}:generateContent"
        started = time.perf_counter()
        try:
            response = await self._client().post(url, json=body, headers=self._headers())
        except httpx.TimeoutException as exc:
            raise ProviderError("gemini", "timed out") from exc
        except httpx.HTTPError as exc:
            raise ProviderError("gemini", f"connection failed ({type(exc).__name__})") from exc
        await self._raise_for_status(response)
        data = response.json()
        u = data.get("usageMetadata") or {}
        log.info("gemini json model=%s in=%s out=%s latency=%.0fms", self.model, u.get("promptTokenCount"), u.get("candidatesTokenCount"), (time.perf_counter() - started) * 1000)
        try:
            parts = data["candidates"][0]["content"]["parts"]
        except (KeyError, IndexError, TypeError) as exc:
            raise ProviderError("gemini", "empty response") from exc
        return "".join(p.get("text", "") for p in parts if not p.get("thought"))

    async def aclose(self) -> None:
        if self._owns_http and self._http is not None:
            await self._http.aclose()
            self._http = None
