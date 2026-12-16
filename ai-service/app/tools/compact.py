"""Shrink backend entities before they reach the model (tokens) or the UI (`data`)."""

from __future__ import annotations

from typing import Any, Callable, Iterable

LIST_CAP = 25


def _trunc(value: Any, n: int) -> Any:
    if isinstance(value, str) and len(value) > n:
        return value[: n - 1].rstrip() + "…"
    return value


def _prune(d: dict[str, Any]) -> dict[str, Any]:
    """Drop None, empty strings/lists and zero-valued counters that add no signal."""
    return {k: v for k, v in d.items() if v is not None and v != "" and v != [] and v != {}}


def task(t: dict[str, Any]) -> dict[str, Any]:
    out = {
        "id": t.get("id"),
        "title": t.get("title"),
        "status": t.get("status"),
        "priority": t.get("priority"),
        "dueDate": t.get("dueDate"),
        "estimateMinutes": t.get("estimateMinutes"),
        "project": t.get("projectName"),
        "projectId": t.get("projectId"),
        "prospect": t.get("prospectName"),
        "prospectId": t.get("prospectId"),
        "parentId": t.get("parentId"),
        "tags": t.get("tags") or None,
        "description": _trunc(t.get("description"), 200),
        "completedAt": t.get("completedAt") if t.get("status") == "done" else None,
        "trackedMinutes": t.get("trackedMinutes") or None,
    }
    if t.get("subtaskCount"):
        out["subtasks"] = f"{t.get('subtaskDoneCount', 0)}/{t['subtaskCount']} done"
    return _prune(out)


def prospect(p: dict[str, Any]) -> dict[str, Any]:
    return _prune(
        {
            "id": p.get("id"),
            "name": p.get("name"),
            "company": p.get("company"),
            "email": p.get("email"),
            "phone": p.get("phone"),
            "website": p.get("website"),
            "stage": p.get("stage"),
            "source": p.get("source"),
            "value": p.get("value"),
            "probability": p.get("probability"),
            "score": p.get("score"),
            "lastContactedAt": p.get("lastContactedAt"),
            "nextFollowUpAt": p.get("nextFollowUpAt"),
            "openTaskCount": p.get("openTaskCount") or None,
            "tags": p.get("tags") or None,
            "notes": _trunc(p.get("notes"), 300),
            "lostReason": p.get("lostReason"),
        }
    )


def activity(a: dict[str, Any]) -> dict[str, Any]:
    return _prune(
        {
            "type": a.get("type"),
            "content": _trunc(a.get("content"), 220),
            "occurredAt": a.get("occurredAt"),
            "prospect": a.get("prospectName"),
        }
    )


def follow_up(f: dict[str, Any]) -> dict[str, Any]:
    return _prune(
        {
            "id": f.get("id"),
            "title": f.get("title"),
            "prospect": f.get("prospectName"),
            "prospectId": f.get("prospectId"),
            "channel": f.get("channel"),
            "dueAt": f.get("dueAt"),
            "done": f.get("done") or None,
        }
    )


def project(p: dict[str, Any]) -> dict[str, Any]:
    return _prune(
        {
            "id": p.get("id"),
            "name": p.get("name"),
            "status": p.get("status"),
            "client": p.get("prospectName"),
            "prospectId": p.get("prospectId"),
            "budget": p.get("budget"),
            "hourlyRate": p.get("hourlyRate"),
            "startDate": p.get("startDate"),
            "dueDate": p.get("dueDate"),
            "tasks": f"{p.get('doneTaskCount', 0)}/{p['taskCount']} done" if p.get("taskCount") else None,
            "trackedMinutes": p.get("trackedMinutes") or None,
            "description": _trunc(p.get("description"), 200),
        }
    )


def time_entry(e: dict[str, Any]) -> dict[str, Any]:
    return _prune(
        {
            "id": e.get("id"),
            "description": _trunc(e.get("description"), 120),
            "task": e.get("taskTitle"),
            "project": e.get("projectName"),
            "startedAt": e.get("startedAt"),
            "endedAt": e.get("endedAt"),
            "running": True if e.get("startedAt") and not e.get("endedAt") else None,
            "minutes": e.get("minutes"),
            "billable": e.get("billable"),
        }
    )


def capped(items: Iterable[dict[str, Any]], fn: Callable[[dict[str, Any]], dict[str, Any]], limit: int = LIST_CAP) -> dict[str, Any]:
    items = list(items or [])
    out: dict[str, Any] = {"count": len(items), "items": [fn(i) for i in items[:limit]]}
    if len(items) > limit:
        out["truncated"] = True
        out["note"] = f"Showing the first {limit} of {len(items)}. Narrow the query with filters to see others."
    return out


def prospect_detail(p: dict[str, Any]) -> dict[str, Any]:
    out = prospect(p)
    acts = p.get("activities") or []
    if acts:
        out["recentActivities"] = [activity(a) for a in acts[:10]]
        if len(acts) > 10:
            out["olderActivities"] = len(acts) - 10
    fus = p.get("followUps") or []
    pending = [f for f in fus if not f.get("done")]
    if pending:
        out["pendingFollowUps"] = [follow_up(f) for f in pending[:10]]
    tasks = p.get("tasks") or []
    if tasks:
        out["tasks"] = [task(t) for t in tasks[:10]]
    projects = p.get("projects") or []
    if projects:
        out["projects"] = [_prune({"id": x.get("id"), "name": x.get("name"), "status": x.get("status")}) for x in projects[:10]]
    return out


def dashboard(d: dict[str, Any]) -> dict[str, Any]:
    prospects = dict(d.get("prospects") or {})
    by_stage = [s for s in prospects.get("byStage") or [] if s.get("count")]
    if by_stage:
        prospects["byStage"] = by_stage
    else:
        prospects.pop("byStage", None)
    follow = dict(d.get("followUps") or {})
    follow["upcoming"] = [follow_up(f) for f in follow.get("upcoming") or []]
    time_block = dict(d.get("time") or {})
    revenue = dict(d.get("revenue") or {})
    return _prune(
        {
            "tasks": d.get("tasks"),
            "prospects": prospects,
            "followUps": _prune(follow),
            "time": time_block,
            "revenue": revenue,
            "todayTasks": [task(t) for t in d.get("todayTasks") or []],
            "recentActivity": [activity(a) for a in (d.get("recentActivity") or [])[:6]],
        }
    )


# --- Tiny shapes for the UI `data` field -----------------------------------

def ui_task(t: dict[str, Any]) -> dict[str, Any]:
    return _prune({k: t.get(k) for k in ("id", "title", "status", "priority", "dueDate", "projectName")})


def ui_prospect(p: dict[str, Any]) -> dict[str, Any]:
    return _prune({k: p.get(k) for k in ("id", "name", "company", "stage", "value", "score")})


def ui_project(p: dict[str, Any]) -> dict[str, Any]:
    return _prune({k: p.get(k) for k in ("id", "name", "status", "color", "dueDate")})


def ui_follow_up(f: dict[str, Any]) -> dict[str, Any]:
    return _prune({k: f.get(k) for k in ("id", "title", "prospectName", "prospectId", "channel", "dueAt", "done")})


def ui_time_entry(e: dict[str, Any]) -> dict[str, Any]:
    return _prune({k: e.get(k) for k in ("id", "description", "taskTitle", "projectName", "startedAt", "endedAt", "minutes", "billable")})


def ui_list(items: list[dict[str, Any]], label_key: str, limit: int = 8) -> dict[str, Any]:
    return {
        "count": len(items),
        "items": [_prune({"id": i.get("id"), label_key: i.get(label_key)}) for i in items[:limit]],
    }
