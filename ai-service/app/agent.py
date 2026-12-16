"""The agent loop: model turns, concurrent tool execution, confirmations and provider fallback.

Around the core loop:
- **Context engineering**: long-term memories, retrieved passages, the open record and a planning
  nudge are assembled into the system prompt; a relevant subset of tools is offered (`tools.selector`).
- **Guardrails**: tool results and passages are scanned and fenced as untrusted data; write tools may
  only target ids seen in this run (`guardrails.IdGuard`); citations are validated while streaming.
- **Observability**: tokens, latency, time-to-first-token and per-tool timings are recorded and sent as
  a final `run` event; a conversation `title` is generated concurrently on the first turn.

Produces `AgentEvent` dicts exactly as defined in docs/API_CONTRACT.md. The stream always
ends with `{"type": "done"}` (preceded by `{"type": "run"}`).
"""

from __future__ import annotations

import asyncio
import logging
import time
import uuid
from dataclasses import dataclass
from typing import Any, AsyncIterator, Awaitable, Callable, Iterable
from zoneinfo import ZoneInfo

from .errors import BackendError, ProviderError, SessionExpiredError
from .guardrails import DATA_NOTICE, GuardStats, IdGuard, guard_payload, scan
from .jsonutil import dumps_compact
from .memory import load_memories, memory_block, rank_memories
from .observability import RunRecorder
from .planning import PLAN_NUDGE, needs_plan
from .prompts import APPROVED_NOTE, CUT_OFF_MESSAGE, MAX_STEPS_MESSAGE, REJECTED_MESSAGE, SAVED_CHANGES_NOTE, agent_system_prompt
from .timeutil import localize_timestamps
from .titles import generate_title
from .rag.citations import CitationGuard
from .rag.query import condense_followup
from .rag.router import route
from .providers.base import LABELS, ChatMessage, Provider, TextDelta, ToolCall, ToolResult, ToolSpec, TurnComplete
from .tools.base import ToolContext, ToolOutcome
from .tools.registry import REGISTRY, confirmation_summary, execute_tool, get_tool, status_for_batch, tool_specs, validate_input
from .tools.selector import ToolSelector

log = logging.getLogger("ai.agent")

Event = dict[str, Any]
MAX_HISTORY_MESSAGES = 40
MAX_MESSAGE_CHARS = 12000
#: How long the end of a run waits for a title still being generated.
TITLE_GRACE_SECONDS = 3.0

_SELECTOR: ToolSelector | None = None


def tool_selector() -> ToolSelector:
    global _SELECTOR
    if _SELECTOR is None:
        _SELECTOR = ToolSelector(REGISTRY.values())
    return _SELECTOR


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


def _result_for(call: ToolCall, outcome: ToolOutcome, guard: GuardStats | None = None, tz: ZoneInfo | None = None) -> ToolResult:
    """Tool result for the model. Timestamps are shown in the user's local time (with offset); with
    guardrails, strings are defanged and flagged payloads carry a data notice."""
    payload: Any = outcome.model_payload()
    if tz is not None:
        payload = localize_timestamps(payload, tz)
    if guard is not None:
        payload, found = guard_payload(payload, guard)
        if found and isinstance(payload, dict):
            payload["securityNote"] = DATA_NOTICE
    return ToolResult(call.id, call.name, dumps_compact(payload), is_error=not outcome.ok)


def _sources_event(outcome: ToolOutcome) -> Event | None:
    return {"type": "sources", "items": outcome.sources} if outcome.sources else None


def _result_event(call: ToolCall, outcome: ToolOutcome, ms: float | None = None) -> Event:
    event: Event = {"type": "tool_result", "id": call.id, "name": call.name, "ok": outcome.ok, "summary": outcome.summary}
    if outcome.data is not None:
        event["data"] = outcome.data
    if ms is not None:
        event["durationMs"] = int(round(ms))
    return event


def _user_messages(history: Iterable[HistoryItem]) -> list[str]:
    return [h.content for h in history if h.role == "user" and (h.content or "").strip()]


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
        tool_selection: str = "all",
        memory: bool = False,
        guardrails: bool = True,
        generate_title: bool = False,
        emit_run: bool = True,
    ) -> None:
        self.providers = providers
        self.ctx = ctx
        self.max_steps = max_steps
        self.tool_timeout = tool_timeout
        self.context = context
        self.context_entity = context_entity
        self._is_disconnected = is_disconnected
        self._fixed_tools = tools is not None
        self.tools = tools if tools is not None else tool_specs()
        self.tool_selection = tool_selection
        self.memory_enabled = memory
        self.guardrails = guardrails
        self.generate_title = generate_title
        self.emit_run = emit_run
        self.recorder = RunRecorder()
        self.ids = IdGuard()
        self._provider_idx = 0
        self._announced: set[int] = set()
        self._text_tail = ""  # last characters of streamed text, for spacing between steps
        self.steps = 0
        #: Successful write/confirm tool runs in this request: a failure after them must not invite a blind retry.
        self.writes_done = 0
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
        self.recorder = RunRecorder()
        title_task: asyncio.Task[str] | None = None
        users = _user_messages(history)
        if self.generate_title and decision is None and len(users) == 1 and self.providers:
            title_task = asyncio.create_task(generate_title(self.providers, users[0]))
        try:
            async for event in self._run(history, pending_action, decision):
                self._track(event)
                yield event
            if self._guard is not None and self._guard.invalid:
                bad = sorted(set(self._guard.invalid))
                log.warning("removed %s citation marker(s) without a source: %s", len(bad), bad)
                yield {"type": "status", "text": f"Removed {len(bad)} citation{'s' if len(bad) != 1 else ''} without a matching source.",
                       "invalidCitations": bad}
        except asyncio.CancelledError:
            log.info("agent cancelled after %s step(s)", self.steps)
            if title_task is not None:
                title_task.cancel()
            raise
        except Exception:  # noqa: BLE001 - keep the stream well-formed no matter what
            log.exception("agent crashed")
            self.recorder.outcome = "error"
            yield self._failure("Something went wrong on my side.")
        finally:
            log.info("agent finished steps=%s latency=%.0fms", self.steps, (time.perf_counter() - started) * 1000)
        if title_task is not None:
            title = await self._await_title(title_task)
            if title:
                yield {"type": "title", "title": title}
        if self.emit_run:
            self.recorder.steps = self.steps
            if self.rag is not None:
                self.recorder.retrieval_searches = self.rag.searches
                self.recorder.retrieval_cache_hits = getattr(self.rag, "cache_hits", 0)
                self.recorder.retrieval_ms = getattr(self.rag, "total_ms", 0.0)
            run_event = self.recorder.snapshot()
            self.recorder.log_line(run_event)
            yield run_event
        yield {"type": "done"}

    @staticmethod
    async def _await_title(task: "asyncio.Task[str]") -> str | None:
        try:
            return await asyncio.wait_for(task, timeout=TITLE_GRACE_SECONDS)
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001 - includes the timeout: no title is fine
            task.cancel()
            return None

    def _track(self, event: Event) -> None:
        """Feeds the run recorder from the outgoing event stream."""
        kind = event.get("type")
        if kind == "start":
            self.recorder.on_start(str(event.get("provider")), str(event.get("model")))
        elif kind == "text" and event.get("delta"):
            self.recorder.on_text()
        elif kind == "error":
            self.recorder.outcome = "error"
        elif kind == "confirm":
            self.recorder.outcome = "confirm"
        elif kind == "plan":
            self.recorder.plan = True
        elif kind == "tool_result":
            self.recorder.on_tool(str(event.get("id")), str(event.get("name")), bool(event.get("ok")), float(event.get("durationMs") or 0))
            if event.get("name") == "remember" and event.get("ok") and (event.get("data") or {}).get("created", True):
                self.recorder.memory_saved += 1
            tool = get_tool(str(event.get("name")))
            if event.get("ok") and tool is not None and tool.kind in ("write", "confirm"):
                self.writes_done += 1

    # ------------------------------------------------------------------ internals
    def _guard_stats(self) -> GuardStats | None:
        return self.recorder.guard if self.guardrails else None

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

    def _failure(self, message: str, retry: str = "Please try again.") -> Event:
        """An error event; once data was changed in this run it says so, because "try again" would repeat those writes."""
        return {"type": "error", "message": f"{message} {SAVED_CHANGES_NOTE if self.writes_done else retry}"}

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

    def _grounding_error(self, call: ToolCall) -> str | None:
        """Write/confirm tools may only target ids seen in this run (guards against invented or injected ids)."""
        tool = get_tool(call.name)
        if not self.guardrails or tool is None or tool.kind not in ("write", "confirm"):
            return None
        error = self.ids.check(call.input if isinstance(call.input, dict) else {})
        if error:
            self.recorder.guard.blocked += 1
            log.warning("blocked %s: ungrounded id(s) %s", call.name, self.ids.unknown_ids(call.input))
        return error

    def _observe(self, outcome: ToolOutcome) -> None:
        self.ids.observe(outcome.data, outcome.model, outcome.sources)

    async def _execute_batch(self, calls: list[ToolCall]) -> AsyncIterator[tuple[ToolCall, ToolOutcome, float]]:
        """Run tool calls concurrently, yielding (call, outcome, milliseconds) as soon as each finishes."""

        async def one(call: ToolCall) -> tuple[ToolCall, ToolOutcome, float]:
            started = time.perf_counter()
            if "__invalid_json__" in call.input:
                return call, ToolOutcome(False, "Invalid input: the arguments were not valid JSON."), 0.0
            blocked = self._grounding_error(call)
            if blocked:
                return call, ToolOutcome(False, blocked), 0.0
            outcome = await execute_tool(self.ctx, call.name, call.input, timeout=self.tool_timeout)
            return call, outcome, (time.perf_counter() - started) * 1000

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
        started = time.perf_counter()
        outcome = await execute_tool(self.ctx, call.name, call.input, timeout=self.preretrieval_timeout)
        yield _result_event(call, outcome, (time.perf_counter() - started) * 1000)
        if outcome.session_expired:
            yield {"type": "error", "message": outcome.summary}
            return
        self._observe(outcome)
        if (src := _sources_event(outcome)) is not None:
            yield src
        from .rag.agentic import preretrieval_block

        block = preretrieval_block(outcome)
        if self.guardrails:
            for p in (outcome.model or {}).get("passages") or []:
                self.recorder.guard.add(scan(p.get("text")))
        yield {"type": "_rag_context", "text": block}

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
            started = time.perf_counter()
            outcome = await execute_tool(self.ctx, call.name, call.input, timeout=self.tool_timeout)
            yield _result_event(call, outcome, (time.perf_counter() - started) * 1000)
            if outcome.session_expired:
                yield {"type": "error", "message": outcome.summary}
                return
            if messages and messages[-1].role == "assistant":
                messages[-1].tool_calls.append(call)
            else:
                if not messages:
                    messages.append(ChatMessage(role="user", content="(continuing)"))
                messages.append(ChatMessage(role="assistant", tool_calls=[call]))
            self._observe(outcome)
            messages.append(_tool_result_message([_result_for(call, outcome, self._guard_stats(), self.ctx.tz)]))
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

        users = _user_messages(history)
        latest = users[-1] if users else ""
        previous = users[-2] if len(users) > 1 else None
        # Ids the agent may legitimately act on: the open record, the user's own words, an approved action.
        self.ids.observe(self.context, self.context_entity, [h.content for h in history], pending_action.input if pending_action else None)

        memory_section = ""
        if self.memory_enabled:
            try:
                memories = await load_memories(self.ctx.backend)
            except SessionExpiredError as exc:
                yield {"type": "error", "message": exc.message}
                return
            picked = rank_memories(memories, " ".join(filter(None, [previous, latest])))
            self.recorder.memory_used = len(picked)
            self.ids.observe([m.id for m in memories])
            memory_section = memory_block(picked, self._guard_stats())

        if self.tool_selection == "auto" and not self._fixed_tools and decision is None:
            selection = tool_selector().select(latest, previous=previous, entity_type=(self.context or {}).get("entityType"))
            if selection.mode == "auto":
                wanted = set(selection.names)
                self.tools = [t for t in self.tools if t.name in wanted]
            self.recorder.selection = selection.mode
        self.recorder.tools_offered = len(self.tools)
        offered = {t.name for t in self.tools}
        plan_nudge = None
        if decision is None and "update_plan" in offered and needs_plan(latest).needed:
            plan_nudge = PLAN_NUDGE

        system = agent_system_prompt(self.ctx.user, self.ctx.now, self.context, self.context_entity,
                                     "\n\n".join(filter(None, [extra, plan_nudge])) or None,
                                     rag=self.rag is not None, rag_context=rag_context,
                                     memory=self.memory_enabled and "remember" in offered, memory_context=memory_section,
                                     planning="update_plan" in offered)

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
                yield self._failure("The AI provider stopped responding mid-answer.")
                return
            except _ProvidersExhausted:
                yield self._failure("All AI providers are unavailable right now.", "Please try again in a moment.")
                return
            assert turn is not None
            self.recorder.on_usage(turn.usage)
            messages.append(turn.message)

            if turn.stop == "max_tokens":
                # The provider cut the turn off (output limit or context window): never end silently, the
                # bubble would look finished (or stay empty when the cut fell inside a tool call).
                log.info("turn stopped at max_tokens")
                note = CUT_OFF_MESSAGE if self._text_tail else CUT_OFF_MESSAGE.lstrip()
                self._text_tail = note[-4:]
                yield {"type": "text", "delta": note}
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
            async for call, outcome, ms in self._execute_batch(runnable):
                yield _result_event(call, outcome, ms)
                if (src := _sources_event(outcome)) is not None:
                    yield src
                for extra_event in outcome.events or []:
                    yield extra_event
                self._observe(outcome)
                results[call.id] = _result_for(call, outcome, self._guard_stats(), self.ctx.tz)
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
                if failure is None:
                    failure = self._grounding_error(first)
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
