"""Round 3: calendar, notifications, rescheduling and recurring tasks in the agent's tools."""

from __future__ import annotations

import json
from typing import Any

from app.tools import REGISTRY, execute_tool
from app.tools.registry import validate_input
from app.tools.selector import ToolSelector
from app.planning import needs_plan

TASK = {"id": "t1", "title": "Weekly review", "status": "done", "priority": "medium", "dueDate": "2026-12-18", "tags": [],
        "recurrence": {"freq": "weekly", "interval": 1, "weekdays": [5], "monthDay": None, "until": None},
        "recurrenceLabel": "Weekly on Fri", "nextOccurrence": {"id": "t2", "dueDate": "2026-12-25"}}

CAL = {
    "from": "2026-12-16", "to": "2026-12-22", "today": "2026-12-16",
    "items": [
        {"id": "follow_up:f1", "type": "follow_up", "entityId": "f1", "title": "Check in", "date": "2026-12-16", "time": "09:00", "done": False,
         "overdue": True, "subtitle": "Acme", "priority": None, "color": None, "amount": None, "recurrence": None, "movable": True, "href": "/prospects/p1"},
        {"id": "task:t1", "type": "task", "entityId": "t1", "title": "Weekly review", "date": "2026-12-18", "time": None, "done": False,
         "overdue": False, "subtitle": None, "priority": "medium", "color": None, "amount": None, "recurrence": "Weekly on Fri", "movable": True, "href": "/tasks?task=t1"},
        {"id": "invoice:i1", "type": "invoice", "entityId": "i1", "title": "INV-2026-0007 due", "date": "2026-12-18", "time": None, "done": False,
         "overdue": False, "subtitle": "Globex", "priority": None, "color": None, "amount": 1200, "recurrence": None, "movable": True, "href": "/invoices/i1"},
    ],
}


def body_of(route: Any, i: int = -1) -> dict[str, Any]:
    return json.loads(route.calls[i].request.content)


async def test_get_agenda_defaults_to_the_next_seven_days_and_groups_by_day(ctx, backend_mock) -> None:
    route = backend_mock.get("/calendar").respond(200, json=CAL)
    outcome = await execute_tool(ctx, "get_agenda", {})
    params = dict(route.calls[-1].request.url.params)
    assert params == {"from": "2026-12-16", "to": "2026-12-22"}
    assert outcome.ok and outcome.summary == "3 open items on the calendar for 2026-12-16 to 2026-12-22 (1 overdue)"
    days = outcome.model["days"]
    assert [d["date"] for d in days] == ["2026-12-16", "2026-12-18"] and days[1]["weekday"] == "Fri"
    assert days[1]["items"][0] == {"type": "task", "id": "t1", "title": "Weekly review", "priority": "medium", "repeats": "Weekly on Fri"}
    assert days[1]["items"][1]["amount"] == 1200 and days[0]["items"][0]["time"] == "09:00"


async def test_get_agenda_passes_types_and_rejects_bad_ranges(ctx, backend_mock) -> None:
    route = backend_mock.get("/calendar").respond(200, json={**CAL, "items": []})
    outcome = await execute_tool(ctx, "get_agenda", {"from": "2026-12-18", "to": "2026-12-18", "types": ["task", "invoice"]})
    assert dict(route.calls[-1].request.url.params)["types"] == "task,invoice"
    assert outcome.summary == "Nothing on the calendar for 2026-12-18"
    bad = await execute_tool(ctx, "get_agenda", {"from": "2026-12-18", "to": "2026-12-01"})
    assert bad.ok is False and "before" in bad.summary
    long = await execute_tool(ctx, "get_agenda", {"from": "2026-01-01", "to": "2026-12-31"})
    assert dict(route.calls[-1].request.url.params)["to"] == "2026-04-02" and long.ok


async def test_get_notifications_counts_unread(ctx, backend_mock) -> None:
    feed = {"generatedAt": "x", "unread": 1, "items": [
        {"id": "task_overdue:t1:2026-12-14", "kind": "task_overdue", "severity": "danger", "title": "Overdue: Ship", "body": "Was due 2026-12-14",
         "at": "x", "href": "/tasks?task=t1", "entity": {"type": "task", "id": "t1"}, "read": False},
        {"id": "invoice_overdue:i1:2026-12-01", "kind": "invoice_overdue", "severity": "danger", "title": "INV is overdue", "body": "$1,200 from Globex",
         "at": "x", "href": "/invoices/i1", "entity": {"type": "invoice", "id": "i1"}, "read": True},
    ]}
    backend_mock.get("/notifications").respond(200, json=feed)
    outcome = await execute_tool(ctx, "get_notifications", {})
    assert outcome.summary == "2 alerts (1 unread)"
    assert outcome.model["items"][0] == {"kind": "task_overdue", "severity": "danger", "title": "Overdue: Ship", "detail": "Was due 2026-12-14", "entityType": "task", "entityId": "t1"}
    only = await execute_tool(ctx, "get_notifications", {"unreadOnly": True})
    assert only.model["count"] == 1


async def test_reschedule_item_posts_to_the_calendar_route(ctx, backend_mock) -> None:
    route = backend_mock.post("/calendar/reschedule").respond(200, json={**CAL["items"][0], "date": "2026-12-24", "time": "09:00"})
    outcome = await execute_tool(ctx, "reschedule_item", {"type": "follow_up", "id": "f1", "date": "2026-12-24"})
    assert body_of(route) == {"type": "follow_up", "id": "f1", "date": "2026-12-24"}
    assert outcome.summary == "Moved the follow-up “Check in” to Thu 2026-12-24 at 09:00"
    assert outcome.data["date"] == "2026-12-24"
    bad = await execute_tool(ctx, "reschedule_item", {"type": "meeting", "id": "f1", "date": "2026-12-24"})
    assert bad.ok is False and "must be one of" in bad.summary


async def test_recurring_tasks_round_trip_through_task_tools(ctx, backend_mock) -> None:
    rule = {"freq": "weekly", "weekdays": [5]}
    created = backend_mock.post("/tasks").respond(200, json={**TASK, "status": "todo", "nextOccurrence": None})
    outcome = await execute_tool(ctx, "create_task", {"title": "Weekly review", "dueDate": "2026-12-18", "recurrence": rule})
    assert body_of(created)["recurrence"] == rule
    assert outcome.summary == "Created task “Weekly review” due 2026-12-18, repeating weekly on Fri"
    assert outcome.model["repeats"] == "Weekly on Fri"
    backend_mock.patch("/tasks/t1").respond(200, json=TASK)
    done = await execute_tool(ctx, "complete_task", {"taskId": "t1"})
    assert done.summary == "Completed task “Weekly review”; the next one is due 2026-12-25"
    assert done.model["nextOccurrence"] == {"id": "t2", "dueDate": "2026-12-25"}
    stop = await execute_tool(ctx, "update_task", {"taskId": "t1", "recurrence": None})
    assert stop.ok


def test_recurrence_schema_is_validated_before_any_call() -> None:
    tool = REGISTRY["create_task"]
    assert validate_input(tool, {"title": "x", "recurrence": {"freq": "weekly", "weekdays": [1, 5], "interval": 2}}) == []
    assert validate_input(tool, {"title": "x", "recurrence": None}) == []
    problems = validate_input(tool, {"title": "x", "recurrence": {"freq": "hourly", "weekdays": [8], "extra": 1}})
    assert any("freq must be one of" in p for p in problems)
    assert any("weekdays[0] must be <= 7" in p for p in problems)
    assert any("extra is not a known field" in p for p in problems)
    assert "input.recurrence.freq is required" in validate_input(tool, {"title": "x", "recurrence": {}})


def test_selector_routes_productivity_requests_and_widens_for_multi_step() -> None:
    selector = ToolSelector(REGISTRY.values())
    assert "get_agenda" in selector.select("What's on my calendar this week?").names
    assert "get_notifications" in selector.select("Any alerts I should look at?").names
    moved = selector.select("Push the follow-up with Marco to next Thursday")
    assert {"reschedule_item", "get_agenda"} <= set(moved.names)
    multi = "Add Priya as a lead, log the intro call, create a project for her, and remind me to send a proposal on Friday"
    assert needs_plan(multi).needed
    narrow = ToolSelector(REGISTRY.values(), top_k=3)
    single = narrow.select("Create a project for Priya")
    widened = narrow.select(multi)
    assert widened.size > single.size
