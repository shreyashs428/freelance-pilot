"""Tool model shared by the registry, the executor and the agent."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Awaitable, Callable, Literal
from zoneinfo import ZoneInfo

from ..backend_client import BackendClient

#: `meta` tools change no data (e.g. `update_plan`): they shape the conversation itself.
ToolKind = Literal["read", "write", "confirm", "llm", "meta"]


@dataclass
class UserProfile:
    name: str = "there"
    timezone: str = "UTC"
    currency: str = "USD"
    hourly_rate: float | None = None


@dataclass
class ToolContext:
    backend: BackendClient
    user: UserProfile
    tz: ZoneInfo
    now: datetime  # aware, in the user's timezone
    #: Per-request retrieval handle (`app.rag.service.RagContext`); None when RAG is off.
    rag: Any = None


@dataclass
class ToolOutcome:
    ok: bool
    summary: str
    #: Small payload for the UI (`tool_result.data`).
    data: Any = None
    #: Compact payload for the model; defaults to `data` when omitted.
    model: Any = None
    session_expired: bool = False
    #: New citation sources for the SSE `sources` event (knowledge search only).
    sources: list[dict[str, Any]] | None = None
    #: Extra SSE events to emit after the tool_result (e.g. `plan`).
    events: list[dict[str, Any]] | None = None

    def model_payload(self) -> dict[str, Any]:
        if not self.ok:
            return {"ok": False, "error": self.summary}
        payload: dict[str, Any] = {"ok": True, "summary": self.summary}
        body = self.model if self.model is not None else self.data
        if body is not None:
            payload["result"] = body
        return payload


Handler = Callable[[ToolContext, dict[str, Any]], Awaitable[ToolOutcome]]
ConfirmSummary = Callable[[ToolContext, dict[str, Any]], Awaitable[str]]


@dataclass(frozen=True)
class Tool:
    name: str
    description: str
    parameters: dict[str, Any]
    handler: Handler
    kind: ToolKind
    #: Progress line shown before the tool runs, e.g. "Checking your pipeline…".
    status: str
    #: Short noun used when several tools run together ("your tasks").
    noun: str
    confirm_summary: ConfirmSummary | None = field(default=None)

    @property
    def requires_confirmation(self) -> bool:
        return self.kind == "confirm"
