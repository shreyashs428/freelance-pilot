"""Per-run agent telemetry: tokens, latency, time-to-first-token, tool timings, retrieval, guardrails.

The agent feeds a `RunRecorder` as it works and emits its snapshot as the last event before `done`
(`{"type": "run", ...}`). The backend stores it with the assistant message; the UI shows it in a
"run details" panel and Settings aggregates it into usage stats. Also logged as one structured line.
"""

from __future__ import annotations

import json
import logging
import time
from dataclasses import dataclass, field
from typing import Any

from .guardrails import GuardStats
from .providers.base import Usage

log = logging.getLogger("ai.run")


@dataclass
class RunRecorder:
    started: float = field(default_factory=time.perf_counter)
    first_token: float | None = None
    provider: str | None = None
    model: str | None = None
    steps: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    cache_read_tokens: int = 0
    tools: list[dict[str, Any]] = field(default_factory=list)
    tools_offered: int | None = None
    selection: str | None = None
    guard: GuardStats = field(default_factory=GuardStats)
    memory_used: int = 0
    memory_saved: int = 0
    plan: bool = False
    outcome: str = "ok"
    retrieval_searches: int = 0
    retrieval_cache_hits: int = 0
    retrieval_ms: float = 0.0

    def on_start(self, provider: str, model: str) -> None:
        self.provider, self.model = provider, model

    def on_text(self) -> None:
        if self.first_token is None:
            self.first_token = time.perf_counter()

    def on_usage(self, usage: Usage | None) -> None:
        if usage is None:
            return
        self.input_tokens += int(usage.input_tokens or 0)
        self.output_tokens += int(usage.output_tokens or 0)
        self.cache_read_tokens += int(getattr(usage, "cache_read_tokens", 0) or 0)

    def on_tool(self, call_id: str, name: str, ok: bool, ms: float) -> None:
        self.tools.append({"id": call_id, "name": name, "ok": bool(ok), "ms": int(round(ms))})

    def snapshot(self) -> dict[str, Any]:
        now = time.perf_counter()
        return {
            "type": "run",
            "provider": self.provider,
            "model": self.model,
            "steps": self.steps,
            "inputTokens": self.input_tokens,
            "outputTokens": self.output_tokens,
            "cacheReadTokens": self.cache_read_tokens,
            "latencyMs": int(round((now - self.started) * 1000)),
            "firstTokenMs": int(round((self.first_token - self.started) * 1000)) if self.first_token is not None else None,
            "toolsOffered": self.tools_offered,
            "toolSelection": self.selection,
            "tools": self.tools[:60],
            "retrieval": {"searches": self.retrieval_searches, "cacheHits": self.retrieval_cache_hits, "ms": int(round(self.retrieval_ms))},
            "guardrails": self.guard.to_api(),
            "memory": {"used": self.memory_used, "saved": self.memory_saved},
            "plan": self.plan,
            "outcome": self.outcome,
        }

    def log_line(self, event: dict[str, Any]) -> None:
        compact = {k: v for k, v in event.items() if k not in ("type", "tools")}
        compact["tools"] = [f"{t['name']}:{t['ms']}ms{'' if t['ok'] else '!'}" for t in event.get("tools", [])]
        log.info("run %s", json.dumps(compact, separators=(",", ":"), default=str))


__all__ = ["RunRecorder"]
