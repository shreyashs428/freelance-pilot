"""Groq adapter: OpenAI-compatible Chat Completions over httpx with streamed tool calls."""

from __future__ import annotations

import json
import logging
import time
from typing import Any, AsyncIterator

import httpx

from ..errors import ProviderError
from .base import ChatMessage, Provider, StreamChunk, TextDelta, ToolCall, ToolSpec, TurnComplete, Usage

log = logging.getLogger("ai.provider.groq")

GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"


def to_openai_tools(tools: list[ToolSpec]) -> list[dict[str, Any]]:
    return [{"type": "function", "function": {"name": t.name, "description": t.description, "parameters": t.parameters}} for t in tools]


def to_openai_messages(system: str, messages: list[ChatMessage]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = [{"role": "system", "content": system}]
    for m in messages:
        if m.role == "user":
            out.append({"role": "user", "content": m.content})
        elif m.role == "assistant":
            msg: dict[str, Any] = {"role": "assistant", "content": m.content or None}
            if m.tool_calls:
                msg["tool_calls"] = [
                    {"id": tc.id, "type": "function", "function": {"name": tc.name, "arguments": json.dumps(tc.input, ensure_ascii=False)}}
                    for tc in m.tool_calls
                ]
            elif not m.content:
                continue
            out.append(msg)
        elif m.role == "tool":
            for r in m.tool_results:
                out.append({"role": "tool", "tool_call_id": r.tool_call_id, "content": r.content})
    return out


class ToolCallAccumulator:
    """Re-assemble streamed `tool_calls` deltas (fragments keyed by `index`)."""

    def __init__(self) -> None:
        self._calls: dict[int, dict[str, Any]] = {}

    def add(self, deltas: list[dict[str, Any]]) -> None:
        for d in deltas:
            idx = int(d.get("index", len(self._calls)))
            slot = self._calls.setdefault(idx, {"id": None, "name": "", "arguments": ""})
            if d.get("id"):
                slot["id"] = d["id"]
            fn = d.get("function") or {}
            if fn.get("name") and not slot["name"]:
                slot["name"] = fn["name"]
            if fn.get("arguments"):
                slot["arguments"] += fn["arguments"]

    def result(self) -> list[ToolCall]:
        calls: list[ToolCall] = []
        for idx in sorted(self._calls):
            slot = self._calls[idx]
            raw = slot["arguments"].strip() or "{}"
            try:
                args = json.loads(raw)
            except ValueError:
                args = {"__invalid_json__": raw[:500]}
            if not isinstance(args, dict):
                args = {"__invalid_json__": raw[:500]}
            calls.append(ToolCall(id=slot["id"] or f"call_{idx}", name=slot["name"], input=args))
        return calls


async def iter_sse_data(response: httpx.Response) -> AsyncIterator[str]:
    """Yield the `data:` payloads of an SSE response (multi-line data joined)."""
    buf: list[str] = []
    async for line in response.aiter_lines():
        if line == "":
            if buf:
                yield "\n".join(buf)
                buf = []
            continue
        if line.startswith(":"):
            continue
        if line.startswith("data:"):
            buf.append(line[5:].lstrip())
    if buf:
        yield "\n".join(buf)


async def _raise_for_status(response: httpx.Response) -> None:
    if response.status_code < 400:
        return
    body = (await response.aread()).decode("utf-8", "replace")
    try:
        err = json.loads(body).get("error", {})
        detail = err.get("message") or err.get("code") or body[:200]
    except (ValueError, AttributeError):
        detail = body[:200]
    raise ProviderError("groq", f"HTTP {response.status_code}: {detail}", status=response.status_code)


class GroqProvider(Provider):
    name = "groq"
    label = "Groq"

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
        return {"Authorization": f"Bearer {self._key}", "Content-Type": "application/json"}

    async def stream_turn(self, system: str, messages: list[ChatMessage], tools: list[ToolSpec]) -> AsyncIterator[StreamChunk]:
        body: dict[str, Any] = {
            "model": self.model,
            "messages": to_openai_messages(system, messages),
            "stream": True,
            "max_completion_tokens": 8192,
        }
        if tools:
            body["tools"] = to_openai_tools(tools)
            body["tool_choice"] = "auto"
        started = time.perf_counter()
        text_parts: list[str] = []
        acc = ToolCallAccumulator()
        finish: str | None = None
        usage = Usage()
        try:
            async with self._client().stream("POST", GROQ_URL, json=body, headers=self._headers()) as response:
                await _raise_for_status(response)
                async for data in iter_sse_data(response):
                    if data == "[DONE]":
                        break
                    try:
                        chunk = json.loads(data)
                    except ValueError:
                        continue
                    if chunk.get("error"):
                        raise ProviderError("groq", str(chunk["error"].get("message", "stream error")))
                    u = chunk.get("usage") or (chunk.get("x_groq") or {}).get("usage")
                    if u:
                        usage = Usage(int(u.get("prompt_tokens") or 0), int(u.get("completion_tokens") or 0))
                    for choice in chunk.get("choices") or []:
                        delta = choice.get("delta") or {}
                        if delta.get("content"):
                            text_parts.append(delta["content"])
                            yield TextDelta(delta["content"])
                        if delta.get("tool_calls"):
                            acc.add(delta["tool_calls"])
                        if choice.get("finish_reason"):
                            finish = choice["finish_reason"]
        except ProviderError:
            raise
        except httpx.TimeoutException as exc:
            raise ProviderError("groq", "timed out") from exc
        except httpx.HTTPError as exc:
            raise ProviderError("groq", f"connection failed ({type(exc).__name__})") from exc

        if finish is None:
            # The connection closed cleanly but early: the text is unfinished and the last tool call may be half
            # written (and still parse). Fail so the agent falls back (or reports it) instead of acting on it.
            raise ProviderError("groq", "the stream ended before the model finished")
        calls = acc.result()
        log.info("groq model=%s finish=%s in=%s out=%s latency=%.0fms", self.model, finish, usage.input_tokens, usage.output_tokens, (time.perf_counter() - started) * 1000)
        message = ChatMessage(role="assistant", content="".join(text_parts), tool_calls=calls)
        if finish == "length":
            message.tool_calls = []
            yield TurnComplete(message, "max_tokens", usage)
            return
        yield TurnComplete(message, "tool_use" if calls else "end", usage)

    async def complete_json(self, system: str, prompt: str) -> str:
        body = {
            "model": self.model,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": prompt + "\n\nReturn a single JSON object."},
            ],
            "response_format": {"type": "json_object"},
            "max_completion_tokens": 4096,
        }
        started = time.perf_counter()
        try:
            response = await self._client().post(GROQ_URL, json=body, headers=self._headers())
        except httpx.TimeoutException as exc:
            raise ProviderError("groq", "timed out") from exc
        except httpx.HTTPError as exc:
            raise ProviderError("groq", f"connection failed ({type(exc).__name__})") from exc
        await _raise_for_status(response)
        data = response.json()
        u = data.get("usage") or {}
        log.info("groq json model=%s in=%s out=%s latency=%.0fms", self.model, u.get("prompt_tokens"), u.get("completion_tokens"), (time.perf_counter() - started) * 1000)
        try:
            return str(data["choices"][0]["message"]["content"] or "")
        except (KeyError, IndexError, TypeError) as exc:
            raise ProviderError("groq", "empty response") from exc

    async def aclose(self) -> None:
        if self._owns_http and self._http is not None:
            await self._http.aclose()
            self._http = None
