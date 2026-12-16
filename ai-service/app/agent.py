"""The agent loop: model turns, concurrent tool execution, confirmations and provider fallback.

Produces `AgentEvent` dicts exactly as defined in docs/API_CONTRACT.md. The stream always
ends with `{"type": "done"}`.
"""

from __future__ import annotations

import asyncio
import logging
import time
import uuid
from dataclasses import dataclass
from typing import Any, AsyncIterator, Awaitable, Callable, Iterable

from .errors import BackendError, ProviderError, SessionExpiredError
from .jsonutil import dumps_compact
from .prompts import APPROVED_NOTE, MAX_STEPS_MESSAGE, REJECTED_MESSAGE, agent_system_prompt
from .rag.citations import CitationGuard
from .rag.query import condense_followup
from .rag.router import route
from .providers.base import LABELS, ChatMessage, Provider, TextDelta, ToolCall, ToolResult, ToolSpec, TurnComplete
from .tools.base import ToolContext, ToolOutcome
from .tools.registry import confirmation_summary, execute_tool, get_tool, status_for_batch, tool_specs, validate_input

log = logging.getLogger("ai.agent")

Event = dict[str, Any]
MAX_HISTORY_MESSAGES = 40
MAX_MESSAGE_CHARS = 12000


@dataclass
class HistoryItem:
    role: str
    content: str


@dataclass
class PendingAction:
    id: str
    name: str
    input: dict[str, Any]


@dataclass
class ActionDecision:
    id: str
    approved: bool


class _ProvidersExhausted(Exception):
    pass


class _MidStreamFailure(Exception):
    pass


def normalize_history(history: Iterable[HistoryItem]) -> list[ChatMessage]:
    """Plain-text history -> alternating neutral messages that start with a user turn."""
    out: list[ChatMessage] = []
    for item in list(history)[-MAX_HISTORY_MESSAGES:]:
        role = item.role if item.role in ("user", "assistant") else "user"
        content = (item.content or "").strip()
        if not content:
            continue
        if len(content) > MAX_MESSAGE_CHARS:
            content = content[:MAX_MESSAGE_CHARS] + "\n…(truncated)"
        if out and out[-1].role == role:
            out[-1].content += "\n\n" + content
        else:
            out.append(ChatMessage(role=role, content=content))  # type: ignore[arg-type]
    while out and out[0].role != "user":
        out.pop(0)
    return out


def _tool_result_message(results: list[ToolResult]) -> ChatMessage:
    return ChatMessage(role="tool", tool_results=results)


def _result_for(call: ToolCall, outcome: ToolOutcome) -> ToolResult:
    return ToolResult(call.id, call.name, dumps_compact(outcome.model_payload()), is_error=not outcome.ok)


def _sources_event(outcome: ToolOutcome) -> Event | None:
    return {"type": "sources", "items": outcome.sources} if outcome.sources else None


def _result_event(call: ToolCall, outcome: ToolOutcome) -> Event:
    event: Event = {"type": "tool_result", "id": call.id, "name": call.name, "ok": outcome.ok, "summary": outcome.summary}
    if outcome.data is not None:
        event["data"] = outcome.data
    return event


class Agent:
    def __init__(
        self,
        *,
        providers: list[Provider],
        ctx: ToolContext,
        max_steps: int = 8,
        tool_timeout: float = 15.0,
        context: dict[str, Any] | None = None,
        context_entity: dict[str, Any] | None = None,
        is_disconnected: Callable[[], Awaitable[bool]] | None = None,
        tools: list[ToolSpec] | None = None,
        preretrieval_timeout: float = 12.0,
    ) -> None:
        self.providers = providers
        self.ctx = ctx
        self.max_steps = max_steps
        self.tool_timeout = tool_timeout
        self.context = context
        self.context_entity = context_entity
        self._is_disconnected = is_disconnected
        self.tools = tools if tools is not None else tool_specs()
        self._provider_idx = 0
        self._announced: set[int] = set()
        self._text_tail = ""  # last characters of streamed text, for spacing between steps
        self.steps = 0
        self.preretrieval_timeout = preretrieval_timeout
        #: Agentic RAG: per-request retrieval context and the streaming citation guard.
        self.rag = getattr(ctx, "rag", None)
        self._guard: CitationGuard | None = CitationGuard(lambda: self.rag.refs.valid) if self.rag is not None else None
        self.route_reasons: list[str] = []

    # ------------------------------------------------------------------ public
    async def run(
        self,
        history: list[HistoryItem],
        pending_action: PendingAction | None = None,
        decision: ActionDecision | None = None,
    ) -> AsyncIterator[Event]:
        started = time.perf_counter()
        try:
            async for event in self._run(history, pending_action, decision):
                yield event
            if self._guard is not None and self._guard.invalid:
                bad = sorted(set(self._guard.invalid))
                log.warning("removed %s citation marker(s) without a source: %s", len(bad), bad)
                yield {"type": "status", "text": f"Removed {len(bad)} citation{'s' if len(bad) != 1 else ''} without a matching source.",
                       "invalidCitations": bad}
        except asyncio.CancelledError:
            log.info("agent cancelled after %s step(s)", self.steps)
            raise
        except Exception:  # noqa: BLE001 - keep the stream well-formed no matter what
            log.exception("agent crashed")
            yield {"type": "error", "message": "Something went wrong on my side. Please try again."}
        finally:
            log.info("agent finished steps=%s latency=%.0fms", self.steps, (time.perf_counter() - started) * 1000)
        yield {"type": "done"}

    # ------------------------------------------------------------------ internals
    async def _disconnected(self) -> bool:
        if self._is_disconnected is None:
            return False
        try:
            return await self._is_disconnected()
        except Exception:  # noqa: BLE001
            return False

    def _start_event(self, idx: int) -> Event:
        p = self.providers[idx]
        self._announced.add(idx)
        return {"type": "start", "provider": p.name, "model": p.model}

    def _space_text(self, text: str) -> str:
        """Separate text of a new step from text streamed in an earlier step."""
        if self._text_tail and not self._text_tail.endswith("\n") and not text.startswith("\n"):
            text = "\n\n" + text
        self._text_tail = (self._text_tail + text)[-4:]
        return text

    async def _model_turn(self, system: str, messages: list[ChatMessage]) -> AsyncIterator[Event | TurnComplete]:
        """One model turn with fallback. Yields text/status/start events, then a TurnComplete."""
        while self._provider_idx < len(self.providers):
            idx = self._provider_idx
            provider = self.providers[idx]
            if idx not in self._announced:
                yield self._start_event(idx)
            streamed = False
            first_delta = True
            try:
                async for chunk in provider.stream_turn(system, messages, self.tools):
                    if isinstance(chunk, TextDelta):
                        text = self._guard.feed(chunk.text) if (self._guard is not None and chunk.text) else chunk.text
                        if not text:
                            continue
                        text = self._space_text(text) if first_delta else text
                        if not first_delta:
                            self._text_tail = (self._text_tail + text)[-4:]
                        first_delta = False
                        streamed = True
                        yield {"type": "text", "delta": text}
                    elif isinstance(chunk, TurnComplete):
                        held = self._guard.flush() if self._guard is not None else ""
                        if held:
                            held = self._space_text(held) if first_delta else held
                            yield {"type": "text", "delta": held}
                        yield chunk
                        return
                raise ProviderError(provider.name, "stream ended without a final message")
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001
                if self._guard is not None and not streamed:
                    self._guard.flush()  # drop text held back from the failed provider
                err = exc if isinstance(exc, ProviderError) else ProviderError(provider.name, f"{type(exc).__name__}: {exc}")
                log.warning("provider %s failed (streamed=%s): %s", provider.name, streamed, err.message)
                if streamed:
                    raise _MidStreamFailure(provider.name) from exc
                self._provider_idx += 1
                if self._provider_idx < len(self.providers):
                    nxt = self.providers[self._provider_idx]
                    yield {"type": "status", "text": f"Switching to {LABELS.get(nxt.name, nxt.name)}…"}
                    continue
                raise _ProvidersExhausted() from exc
        raise _ProvidersExhausted()

    async def _execute_batch(self, calls: list[ToolCall]) -> AsyncIterator[tuple[ToolCall, ToolOutcome]]:
        """Run tool calls concurrently, yielding each outcome as soon as it finishes."""

        async def one(call: ToolCall) -> tuple[ToolCall, ToolOutcome]:
            if "__invalid_json__" in call.input:
                return call, ToolOutcome(False, "Invalid input: the arguments were not valid JSON.")
            return call, await execute_tool(self.ctx, call.name, call.input, timeout=self.tool_timeout)

        tasks = [asyncio.create_task(one(c)) for c in calls]
        try:
            for fut in asyncio.as_completed(tasks):
                yield await fut
        finally:
            for t in tasks:
                if not t.done():
                    t.cancel()

    async def _preretrieve(self, history: list[HistoryItem], messages: list[ChatMessage]) -> AsyncIterator[Event]:
        """Adaptive retrieval routing + pre-retrieval before the first model turn.

        Emits the same `status`/`tool_call`/`tool_result`/`sources` events as a model-initiated
        `search_knowledge`, then an internal `_rag_context` event carrying the prompt section.
        """
        users = [h.content for h in history if h.role == "user" and (h.content or "").strip()]
        if not users:
            return
        previous = users[-2] if len(users) > 1 else None
        query = condense_followup(users[-1], previous)
        decision = route(query)
        self.route_reasons = decision.reasons
        log.info("rag route retrieve=%s score=%s reasons=%s", decision.retrieve, decision.score, decision.reasons)
        if not decision.retrieve:
            return
        self.rag.history_hint = previous
        if self.providers and self._provider_idx not in self._announced:
            yield self._start_event(self._provider_idx)
        call = ToolCall(f"rag_{uuid.uuid4().hex[:12]}", "search_knowledge", {"query": query[:500]})
        yield {"type": "status", "text": "Searching your knowledge base…"}
        yield {"type": "tool_call", "id": call.id, "name": call.name, "input": call.input}
        outcome = await execute_tool(self.ctx, call.name, call.input, timeout=self.preretrieval_timeout)
        yield _result_event(call, outcome)
        if outcome.session_expired:
            yield {"type": "error", "message": outcome.summary}
            return
        if (src := _sources_event(outcome)) is not None:
            yield src
        from .rag.agentic import preretrieval_block

        yield {"type": "_rag_context", "text": preretrieval_block(outcome)}

    async def _run(
        self,
        history: list[HistoryItem],
        pending_action: PendingAction | None,
        decision: ActionDecision | None,
    ) -> AsyncIterator[Event]:
        if not self.providers:
            yield {"type": "error", "message": "AI is not configured."}
            return
        messages = normalize_history(history)
        extra: str | None = None

        if decision is not None:
            if pending_action is None or pending_action.id != decision.id:
                yield {"type": "error", "message": "That action is no longer pending. Ask me again if you still want it."}
                return
            if not decision.approved:
                yield {"type": "text", "delta": REJECTED_MESSAGE}
                return
            tool = get_tool(pending_action.name)
            if tool is None or not tool.requires_confirmation:
                yield {"type": "error", "message": "That action can't be run."}
                return
            call = ToolCall(pending_action.id, pending_action.name, dict(pending_action.input or {}))
            yield {"type": "tool_call", "id": call.id, "name": call.name, "input": call.input}
            outcome = await execute_tool(self.ctx, call.name, call.input, timeout=self.tool_timeout)
            yield _result_event(call, outcome)
            if outcome.session_expired:
                yield {"type": "error", "message": outcome.summary}
                return
            if messages and messages[-1].role == "assistant":
                messages[-1].tool_calls.append(call)
            else:
                if not messages:
                    messages.append(ChatMessage(role="user", content="(continuing)"))
                messages.append(ChatMessage(role="assistant", tool_calls=[call]))
            messages.append(_tool_result_message([_result_for(call, outcome)]))
            extra = APPROVED_NOTE
        elif not messages or messages[-1].role != "user":
            yield {"type": "error", "message": "There is no message to respond to."}
            return

        rag_context: str | None = None
        if self.rag is not None and decision is None:
            async for event in self._preretrieve(history, messages):
                if event.get("type") == "_rag_context":
                    rag_context = event["text"]
                    continue
                yield event
                if event.get("type") == "error":
                    return

        system = agent_system_prompt(self.ctx.user, self.ctx.now, self.context, self.context_entity, extra,
                                     rag=self.rag is not None, rag_context=rag_context)

        for step in range(self.max_steps):
            if await self._disconnected():
                log.info("client disconnected; stopping before step %s", step + 1)
                return
            self.steps = step + 1
            turn: TurnComplete | None = None
            try:
                async for item in self._model_turn(system, messages):
                    if isinstance(item, TurnComplete):
                        turn = item
                    else:
                        yield item
            except _MidStreamFailure:
                yield {"type": "error", "message": "The AI provider stopped responding mid-answer. Please try again."}
                return
            except _ProvidersExhausted:
                yield {"type": "error", "message": "All AI providers are unavailable right now. Please try again in a moment."}
                return
            assert turn is not None
            messages.append(turn.message)

            if turn.stop == "max_tokens":
                log.info("turn stopped at max_tokens")
                return
            calls = turn.message.tool_calls
            if not calls:
                return

            yield {"type": "status", "text": status_for_batch([c.name for c in calls])}
            gated = [c for c in calls if (t := get_tool(c.name)) is not None and t.requires_confirmation]
            runnable = [c for c in calls if c not in gated]
            for c in runnable:
                yield {"type": "tool_call", "id": c.id, "name": c.name, "input": c.input}

            results: dict[str, ToolResult] = {}
            session_expired: ToolOutcome | None = None
            async for call, outcome in self._execute_batch(runnable):
                yield _result_event(call, outcome)
                if (src := _sources_event(outcome)) is not None:
                    yield src
                results[call.id] = _result_for(call, outcome)
                if outcome.session_expired:
                    session_expired = outcome
            if session_expired is not None:
                yield {"type": "error", "message": session_expired.summary}
                return

            if gated:
                first, rest = gated[0], gated[1:]
                tool = get_tool(first.name)
                assert tool is not None
                problems = validate_input(tool, first.input)
                failure: str | None = "Invalid input: " + "; ".join(problems[:5]) if problems else None
                summary = ""
                if failure is None:
                    try:
                        summary = await confirmation_summary(self.ctx, tool, first.input, timeout=self.tool_timeout)
                    except SessionExpiredError as exc:
                        yield {"type": "error", "message": exc.message}
                        return
                    except BackendError as exc:
                        failure = f"{'Not found' if exc.status == 404 else 'Error'}: {exc.message}"
                    except asyncio.TimeoutError:
                        summary = f"Run {first.name.replace('_', ' ')}?"
                if failure is None:
                    yield {"type": "confirm", "id": str(uuid.uuid4()), "name": first.name, "input": first.input, "summary": summary}
                    return  # the stream ends; the user's decision arrives in a new request
                results[first.id] = ToolResult(first.id, first.name, dumps_compact({"ok": False, "error": failure}), True)
                for c in rest:
                    results[c.id] = ToolResult(c.id, c.name, dumps_compact({"ok": False, "error": "Not run: only one action needing confirmation can be requested at a time."}), True)

            messages.append(_tool_result_message([results[c.id] for c in calls if c.id in results]))

        yield {"type": "text", "delta": MAX_STEPS_MESSAGE}
