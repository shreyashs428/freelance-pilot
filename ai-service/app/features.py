"""Non-chat AI features: prospect insights, daily briefing, task breakdown, email drafts.

Each feature fetches its own data from the backend with the user's token, makes one
structured model call (strict JSON, validated with pydantic; one retry on bad output, then
the next provider) and returns the contract shape.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import date
from typing import Any, Literal, TypeVar

from pydantic import BaseModel, Field, ValidationError, field_validator

from .backend_client import BackendClient
from .errors import ProviderError
from .jsonutil import extract_json_object
from .prompts import JSON_SYSTEM, breakdown_prompt, briefing_prompt, draft_email_prompt, insights_prompt
from .providers.base import Provider
from .tools import compact as C
from .tools.base import UserProfile
from .tools.definitions import PRIORITY_WEIGHT
from .rag.agentic import related_knowledge
from .timeutil import local_date_of, localize_timestamps, now_in, get_zone

log = logging.getLogger("ai.features")

M = TypeVar("M", bound=BaseModel)


class AIFailedError(Exception):
    pass


# --------------------------------------------------------------------------- output models

def _clean_list(values: Any) -> list[str]:
    if not isinstance(values, list):
        return []
    return [str(v).strip() for v in values if isinstance(v, (str, int, float)) and str(v).strip()]


class EmailDraft(BaseModel):
    subject: str = Field(min_length=1)
    body: str = Field(min_length=1)


class InsightsOut(BaseModel):
    summary: str = Field(min_length=1)
    score: int
    nextSteps: list[str] = Field(min_length=1)
    risks: list[str] = Field(default_factory=list)
    emailDraft: EmailDraft | None = None

    @field_validator("score", mode="before")
    @classmethod
    def _score(cls, v: Any) -> int:
        return max(0, min(100, int(round(float(v)))))

    @field_validator("nextSteps", mode="before")
    @classmethod
    def _steps(cls, v: Any) -> list[str]:
        return _clean_list(v)[:5]

    @field_validator("risks", mode="before")
    @classmethod
    def _risks(cls, v: Any) -> list[str]:
        return _clean_list(v)[:5]

    @field_validator("emailDraft", mode="before")
    @classmethod
    def _draft(cls, v: Any) -> Any:
        if isinstance(v, dict) and v.get("subject") and v.get("body"):
            return v
        return None


class FocusItem(BaseModel):
    title: str = Field(min_length=1)
    reason: str = ""
    taskId: str | None = None
    prospectId: str | None = None


class BriefingOut(BaseModel):
    greeting: str = Field(min_length=1)
    summary: str = Field(min_length=1)
    focus: list[FocusItem] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)

    @field_validator("warnings", mode="before")
    @classmethod
    def _warnings(cls, v: Any) -> list[str]:
        return _clean_list(v)[:6]


class SubtaskOut(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    estimateMinutes: int = 30

    @field_validator("estimateMinutes", mode="before")
    @classmethod
    def _minutes(cls, v: Any) -> int:
        try:
            return max(5, min(480, int(round(float(v)))))
        except (TypeError, ValueError):
            return 30


class BreakdownOut(BaseModel):
    subtasks: list[SubtaskOut] = Field(min_length=1)

    @field_validator("subtasks", mode="after")
    @classmethod
    def _cap(cls, v: list[SubtaskOut]) -> list[SubtaskOut]:
        return v[:12]


EmailPurpose = Literal["follow_up", "proposal", "intro", "thank_you", "custom"]


# --------------------------------------------------------------------------- structured call

RETRY_HINT = "\n\nYour previous answer was not valid JSON for the requested shape. Reply with ONLY the JSON object."


async def structured_call(providers: list[Provider], prompt: str, model: type[M], *, timeout: float = 90.0) -> M:
    errors: list[str] = []
    for provider in providers:
        for attempt in range(2):
            try:
                text = await asyncio.wait_for(provider.complete_json(JSON_SYSTEM, prompt + (RETRY_HINT if attempt else "")), timeout=timeout)
            except ProviderError as exc:
                errors.append(f"{provider.name}: {exc.message}")
                break
            except asyncio.TimeoutError:
                errors.append(f"{provider.name}: timed out")
                break
            try:
                return model.model_validate(extract_json_object(text))
            except (ValueError, ValidationError) as exc:
                log.warning("%s returned unusable JSON (attempt %s): %s", provider.name, attempt + 1, str(exc)[:200])
                errors.append(f"{provider.name}: invalid output")
    log.error("structured call failed: %s", "; ".join(errors))
    raise AIFailedError("The AI could not produce a usable answer right now. Please try again.")


# --------------------------------------------------------------------------- features

def _who(p: dict[str, Any]) -> str:
    return " ".join(str(x) for x in (p.get("name"), p.get("company")) if x)


async def prospect_insights(
    providers: list[Provider], backend: BackendClient, prospect_id: str, user: UserProfile, *, rag: Any = None
) -> dict[str, Any]:
    p = await backend.get(f"/prospects/{prospect_id}")
    tz = get_zone(user.timezone)
    # RAG: proposals, meeting notes and terms tied to this prospect (activities are already in DATA).
    knowledge = await related_knowledge(rag, [
        (f"{_who(p)} proposal pricing scope requirements concerns commitments", {"prospect_id": prospect_id, "source_types": ["doc"], "k": 4}),
    ], limit=4)
    out = await structured_call(providers, insights_prompt(localize_timestamps(C.prospect_detail(p), tz), now_in(tz).date().isoformat(), user.currency, knowledge), InsightsOut)
    backend_score = p.get("score")
    score = out.score
    if isinstance(backend_score, (int, float)):
        score = int(round(0.5 * float(backend_score) + 0.5 * out.score))
    result: dict[str, Any] = {"summary": out.summary, "score": max(0, min(100, score)), "nextSteps": out.nextSteps, "risks": out.risks}
    if out.emailDraft is not None:
        result["emailDraft"] = out.emailDraft.model_dump()
    return result


def _rank_tasks(tasks: list[dict[str, Any]], today: date) -> list[dict[str, Any]]:
    def key(t: dict[str, Any]) -> tuple[int, int, str]:
        due = t.get("dueDate")
        overdue = 0
        if due:
            try:
                overdue = (today - date.fromisoformat(due)).days
            except ValueError:
                overdue = 0
        return (-(PRIORITY_WEIGHT.get(t.get("priority") or "medium", 10) + (50 if overdue > 0 else 40 if overdue == 0 and due else 0)), -overdue, t.get("title") or "")

    return sorted(tasks, key=key)


async def daily_briefing(providers: list[Provider], backend: BackendClient, user: UserProfile, *, rag: Any = None) -> dict[str, Any]:
    tz = get_zone(user.timezone)
    now = now_in(tz)
    dash, tasks, follow_ups, prospects = await asyncio.gather(
        backend.get("/dashboard"),
        backend.get("/tasks", includeDone=False),
        backend.get("/follow-ups", status="pending"),
        backend.get("/prospects"),
    )
    today = now.date()
    open_tasks = _rank_tasks([t for t in tasks or [] if t.get("status") != "done"], today)[:15]
    due_follow_ups = [f for f in follow_ups or [] if (d := local_date_of(f.get("dueAt"), tz)) is not None and d <= today]
    cold = []
    for p in prospects or []:
        if p.get("stage") in ("won", "lost", "lead") or p.get("nextFollowUpAt"):
            continue
        last = local_date_of(p.get("lastContactedAt"), tz)
        if last is None or (today - last).days >= 7:
            cold.append({**C.prospect(p), "daysSinceContact": (today - last).days if last else None})
    data = {
        "dashboard": C.dashboard(dash),
        "topOpenTasks": [C.task(t) for t in open_tasks],
        "followUpsDueByToday": [C.follow_up(f) for f in due_follow_ups[:10]],
        "dealsWithoutRecentContact": sorted(cold, key=lambda x: -float(x.get("value") or 0))[:5],
    }
    knowledge = await related_knowledge(rag, [
        ("meeting call notes promised agreed next steps in the last 14 days", {"source_types": ["doc", "activity"], "k": 4}),
    ], limit=4)
    out = await structured_call(providers, briefing_prompt(localize_timestamps(data, tz), user.name, now, user.timezone, knowledge), BriefingOut)
    task_ids = {t.get("id") for t in tasks or []}
    prospect_ids = {p.get("id") for p in prospects or []} | {f.get("prospectId") for f in follow_ups or []}
    focus: list[dict[str, Any]] = []
    for item in out.focus[:5]:
        entry: dict[str, Any] = {"title": item.title, "reason": item.reason}
        if item.taskId and item.taskId in task_ids:
            entry["taskId"] = item.taskId
        if item.prospectId and item.prospectId in prospect_ids:
            entry["prospectId"] = item.prospectId
        focus.append(entry)
    return {"greeting": out.greeting, "summary": out.summary, "focus": focus, "warnings": out.warnings}


async def task_breakdown(providers: list[Provider], backend: BackendClient, task_id: str, create: bool) -> dict[str, Any]:
    task = await backend.get(f"/tasks/{task_id}")
    model = C.task(task)
    subs = task.get("subtasks") or []
    if subs:
        model["existingSubtasks"] = [s.get("title") for s in subs]
    out = await structured_call(providers, breakdown_prompt(model), BreakdownOut)
    subtasks = [s.model_dump() for s in out.subtasks]
    created: list[dict[str, Any]] = []
    if create:
        inherited = {k: task[k] for k in ("projectId", "prospectId") if task.get(k)}
        if task.get("priority"):
            inherited["priority"] = task["priority"]
        for s in subtasks:
            created.append(await backend.post("/tasks", {**inherited, "title": s["title"], "estimateMinutes": s["estimateMinutes"], "parentId": task["id"]}))
    return {"subtasks": subtasks, "created": created}


PURPOSE_QUERIES = {
    "follow_up": "follow-up email template check-in",
    "proposal": "proposal pricing scope timeline terms",
    "intro": "cold introduction email template case study results",
    "thank_you": "thank you email testimonial",
    "custom": "email template",
}


async def draft_email(
    providers: list[Provider], backend: BackendClient, prospect_id: str, purpose: str, notes: str | None, user: UserProfile, *, rag: Any = None
) -> dict[str, Any]:
    p = await backend.get(f"/prospects/{prospect_id}")
    tz = get_zone(user.timezone)
    topic = PURPOSE_QUERIES.get(purpose, PURPOSE_QUERIES["custom"])
    knowledge = await related_knowledge(rag, [
        # this prospect's own history (proposals, call notes) ...
        (f"{_who(p)} {topic} {notes or ''}".strip(), {"prospect_id": prospect_id, "k": 3}),
        # ... and the freelancer's reusable templates / proposals / case studies
        (f"{topic} {notes or ''}".strip(), {"source_types": ["doc"], "k": 2}),
    ], limit=5)
    out = await structured_call(providers, draft_email_prompt(localize_timestamps(C.prospect_detail(p), tz), purpose, notes, user, now_in(tz).date().isoformat(), knowledge), EmailDraft)
    return {"subject": out.subject.strip(), "body": out.body.strip()}
