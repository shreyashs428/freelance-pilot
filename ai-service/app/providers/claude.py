"""Anthropic Claude adapter (official `anthropic` SDK, streaming, manual tool loop).

Model rules for claude-opus-5-5 respected here: no `thinking`/`temperature`/`top_p`/`top_k`/
`budget_tokens`, no forced `tool_choice`, no assistant prefill, `max_tokens` 16000, and
`stop_reason` is checked (`refusal` -> provider failure so the agent can fall back).
"""

from __future__ import annotations

import logging
import time
from typing import Any, AsyncIterator

import anthropic

from ..errors import ProviderError
from .base import ChatMessage, Provider, StreamChunk, TextDelta, ToolCall, ToolSpec, TurnComplete, Usage

log = logging.getLogger("ai.provider.claude")

MAX_TOKENS = 16000
FALLBACK_BETA = "server-side-fallback-2026-07-01"


def to_claude_tools(tools: list[ToolSpec]) -> list[dict[str, Any]]:
    return [
        {
            "name": t.name,
            "description": t.description,
            "input_schema": t.parameters,
            # Inputs stream as generated; we validate every input ourselves before running it.
            "eager_input_streaming": True,
        }
        for t in tools
    ]


def to_claude_messages(messages: list[ChatMessage]) -> list[dict[str, Any]]:
    """Neutral history -> Anthropic `messages`.

    - Assistant turns produced by Claude in this request are replayed from `raw["claude"]`
      unchanged (keeps thinking blocks valid inside the tool loop).
    - Other assistant turns are rebuilt as text + tool_use blocks.
    - A `tool` turn becomes ONE user message holding every tool_result block.
    """
    out: list[dict[str, Any]] = []
    for m in messages:
        if m.role == "user":
            out.append({"role": "user", "content": m.content})
        elif m.role == "assistant":
            raw = m.raw.get("claude")
            if raw is not None:
                out.append({"role": "assistant", "content": raw})
                continue
            blocks: list[dict[str, Any]] = []
            if m.content:
                blocks.append({"type": "text", "text": m.content})
            for tc in m.tool_calls:
                blocks.append({"type": "tool_use", "id": tc.id, "name": tc.name, "input": tc.input})
            if blocks:
                out.append({"role": "assistant", "content": blocks})
        elif m.role == "tool":
            out.append(
                {
                    "role": "user",
                    "content": [
                        {
                            "type": "tool_result",
                            "tool_use_id": r.tool_call_id,
                            "content": r.content,
                            **({"is_error": True} if r.is_error else {}),
                        }
                        for r in m.tool_results
                    ],
                }
            )
    return out


def _block_field(block: Any, name: str, default: Any = None) -> Any:
    if isinstance(block, dict):
        return block.get(name, default)
    return getattr(block, name, default)


def _map_error(exc: Exception) -> ProviderError:
    if isinstance(exc, anthropic.AuthenticationError):
        return ProviderError("claude", "authentication failed (check ANTHROPIC_API_KEY)", status=401)
    if isinstance(exc, anthropic.PermissionDeniedError):
        return ProviderError("claude", "permission denied for this model", status=403)
    if isinstance(exc, anthropic.RateLimitError):
        return ProviderError("claude", "rate limited", status=429)
    if isinstance(exc, anthropic.BadRequestError):
        return ProviderError("claude", f"bad request: {getattr(exc, 'message', exc)}", status=400)
    if isinstance(exc, anthropic.APIStatusError):
        return ProviderError("claude", f"API error {exc.status_code}", status=exc.status_code)
    if isinstance(exc, anthropic.APITimeoutError):
        return ProviderError("claude", "timed out")
    if isinstance(exc, anthropic.APIConnectionError):
        return ProviderError("claude", "connection failed")
    return ProviderError("claude", f"unexpected error: {type(exc).__name__}")


class ClaudeProvider(Provider):
    name = "claude"
    label = "Claude"

    def __init__(
        self,
        api_key: str,
        model: str,
        *,
        timeout: float = 120.0,
        server_fallback: bool = True,
        client: Any = None,
    ) -> None:
        self.model = model
        self.server_fallback = server_fallback
        self._client = client or anthropic.AsyncAnthropic(api_key=api_key, timeout=timeout, max_retries=1)

    def _stream_manager(self, **kwargs: Any) -> Any:
        if self.server_fallback:
            return self._client.beta.messages.stream(betas=[FALLBACK_BETA], fallbacks="default", **kwargs)
        return self._client.messages.stream(**kwargs)

    async def stream_turn(
        self, system: str, messages: list[ChatMessage], tools: list[ToolSpec]
    ) -> AsyncIterator[StreamChunk]:
        kwargs: dict[str, Any] = {
            "model": self.model,
            "max_tokens": MAX_TOKENS,
            "system": system,
            "messages": to_claude_messages(messages),
            # Auto-cache the growing prefix: later turns of the tool loop reuse it.
            "cache_control": {"type": "ephemeral"},
        }
        if tools:
            kwargs["tools"] = to_claude_tools(tools)
        started = time.perf_counter()
        try:
            async with self._stream_manager(**kwargs) as stream:
                async for event in stream:
                    if getattr(event, "type", None) == "text" and getattr(event, "text", ""):
                        yield TextDelta(event.text)
                final = await stream.get_final_message()
        except ProviderError:
            raise
        except ValueError as exc:  # tool input JSON the SDK could not parse at all
            raise ProviderError("claude", f"malformed streamed tool input ({exc})") from exc
        except anthropic.AnthropicError as exc:
            raise _map_error(exc) from exc

        stop_reason = getattr(final, "stop_reason", None)
        usage = Usage(
            input_tokens=int(getattr(final.usage, "input_tokens", 0) or 0),
            output_tokens=int(getattr(final.usage, "output_tokens", 0) or 0),
            cache_read_tokens=int(getattr(final.usage, "cache_read_input_tokens", 0) or 0),
        )
        log.info(
            "claude model=%s stop=%s in=%s out=%s cache_read=%s latency=%.0fms",
            getattr(final, "model", self.model), stop_reason, usage.input_tokens, usage.output_tokens,
            getattr(final.usage, "cache_read_input_tokens", 0), (time.perf_counter() - started) * 1000,
        )
        if stop_reason == "refusal":
            raise ProviderError("claude", "the model declined this request")

        content = list(final.content)
        text = "".join(_block_field(b, "text", "") for b in content if _block_field(b, "type") == "text")
        calls = [
            ToolCall(id=_block_field(b, "id"), name=_block_field(b, "name"), input=_block_field(b, "input") or {})
            for b in content
            if _block_field(b, "type") == "tool_use"
        ]
        message = ChatMessage(role="assistant", content=text, tool_calls=calls, raw={"claude": content})
        if stop_reason in ("max_tokens", "model_context_window_exceeded"):
            # A truncated tool input parses as a partial object: never run it.
            message.tool_calls = []
            yield TurnComplete(message, "max_tokens", usage)
            return
        yield TurnComplete(message, "tool_use" if calls else "end", usage)

    async def complete_json(self, system: str, prompt: str) -> str:
        chunks: list[str] = []
        msg = ChatMessage(role="user", content=prompt + "\n\nRespond with a single JSON object only, no prose, no code fences.")
        async for chunk in self.stream_turn(system, [msg], []):
            if isinstance(chunk, TextDelta):
                chunks.append(chunk.text)
            elif isinstance(chunk, TurnComplete) and not chunks:
                chunks.append(chunk.message.content)
        return "".join(chunks)

    async def aclose(self) -> None:
        close = getattr(self._client, "close", None)
        if close is not None:
            await close()


__all__ = ["ClaudeProvider", "to_claude_messages", "to_claude_tools"]
