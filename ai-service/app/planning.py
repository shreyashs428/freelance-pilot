"""Explicit planning for multi-step requests.

`needs_plan()` is a zero-cost heuristic that spots requests with several distinct actions ("move
Acme to won, invoice their unbilled time and schedule a kickoff next Monday"). For those the system
prompt asks the model to call `update_plan` first; the plan is streamed to the UI as a `plan` event
and updated as steps complete, so the user sees what the agent intends before it acts.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

PLAN_STATUSES = ["pending", "in_progress", "done", "skipped"]
MAX_STEPS = 8

_ACTIONS = re.compile(
    r"\b(create|add|make|schedul\w*|book|move|mark|complete|finish|close|delete|remove|archiv\w*|start|stop|log|updat\w*|set|renam\w*|"
    r"assign|reschedul\w*|chang\w*|draft|writ\w*|send|email|invoic\w*|bill|remind|follow[- ]up|plan|prioriti[sz]\w*|summari[sz]\w*|"
    r"review|check|find|list|break (it )?down|split|merge|tag|prepar\w*|estimat\w*)\b", re.I)
_SEQUENCERS = re.compile(r"\b(and then|then|after that|afterwards|next|finally|also|as well as|plus|first)\b|;|\n\s*(\d+[.)]|[-*•])\s", re.I)
_SMALL = re.compile(r"^(hi|hello|hey|thanks|thank you|ok|okay|yes|no|sure|continue|go on|do it)\b", re.I)


@dataclass
class PlanHint:
    needed: bool
    actions: int
    reason: str


def needs_plan(message: str) -> PlanHint:
    text = " ".join((message or "").split())
    if not text or _SMALL.match(text) or len(text) < 25:
        return PlanHint(False, 0, "short")
    verbs = {m.group(1).lower().split()[0][:6] for m in _ACTIONS.finditer(text)}
    seq = len(_SEQUENCERS.findall(message or ""))
    clauses = len(re.findall(r",| and ", text))
    actions = len(verbs)
    if actions >= 3 and (seq >= 1 or clauses >= 2):
        return PlanHint(True, actions, f"{actions} actions")
    if actions >= 2 and seq >= 2:
        return PlanHint(True, actions, "sequenced actions")
    if re.search(r"\b(step by step|multi-?step|plan (this|it) out)\b", text, re.I):
        return PlanHint(True, actions, "explicit request")
    return PlanHint(False, actions, "single action")


PLAN_RULES = """\
## Planning
- For a request with three or more distinct actions (or a multi-step workflow), call `update_plan` FIRST with 2-6 short steps in order (imperative, under 60 characters each, no ids), then work through them. Call `update_plan` again to mark steps `in_progress`/`done` (send the full list each time) — at least once at the end so the user sees everything done or `skipped`.
- Don't plan simple questions or single actions."""

PLAN_NUDGE = ("## This request\nThe latest message asks for several things. Start by calling `update_plan` with the steps, "
              "then do them in order and mark them done; finish every step (or say why one was skipped) before the final answer.")


def normalize_steps(raw: Any) -> list[dict[str, str]]:
    """Validated, capped plan steps with stable ids s1..sn."""
    steps: list[dict[str, str]] = []
    for i, item in enumerate(raw or []):
        if len(steps) >= MAX_STEPS:
            break
        if not isinstance(item, dict):
            continue
        title = " ".join(str(item.get("title") or "").split())[:120]
        if not title:
            continue
        status = item.get("status") if item.get("status") in PLAN_STATUSES else "pending"
        steps.append({"id": f"s{len(steps) + 1}", "title": title, "status": status})
    return steps


def plan_summary(steps: list[dict[str, str]]) -> str:
    done = sum(1 for s in steps if s["status"] in ("done", "skipped"))
    if done == len(steps):
        return f"Completed a {len(steps)}-step plan"
    current = next((s["title"] for s in steps if s["status"] == "in_progress"), None)
    return f"Plan: {done}/{len(steps)} steps done" + (f" — now: {current}" if current else "")


__all__ = ["MAX_STEPS", "PLAN_NUDGE", "PLAN_RULES", "PLAN_STATUSES", "PlanHint", "needs_plan", "normalize_steps", "plan_summary"]
