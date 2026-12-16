from __future__ import annotations

import json
from typing import Any

import httpx
import pytest

from app.tools import execute_tool

TASK = {"id": "t1", "title": "Send invoice", "status": "todo", "priority": "high", "dueDate": "2026-12-18", "projectId": "pr1",
        "prospectId": "p1", "projectName": "Website", "prospectName": "Acme", "parentId": None, "tags": [], "subtaskCount": 0,
        "subtaskDoneCount": 0, "trackedMinutes": 0, "description": None, "estimateMinutes": 30}
PROSPECT = {"id": "p1", "name": "Jane Doe", "company": "Acme", "stage": "proposal", "value": 5000, "probability": 60, "score": 72,
            "email": "jane@acme.test", "tags": [], "notes": None, "lastContactedAt": "2026-12-01T10:00:00.000Z", "nextFollowUpAt": None,
            "activities": [{"type": "call", "content": "Discussed scope", "occurredAt": "2026-12-01T10:00:00.000Z"}], "followUps": [], "tasks": [], "projects": []}
PROJECT = {"id": "pr1", "name": "Website", "status": "active", "taskCount": 3, "doneTaskCount": 1, "color": "#6366f1"}
FOLLOW = {"id": "f1", "title": "Check in", "prospectId": "p1", "prospectName": "Jane Doe", "channel": "email", "dueAt": "2026-12-18T09:00:00.000Z", "done": False}
ENTRY = {"id": "e1", "description": "Design", "taskTitle": "Send invoice", "minutes": 90, "billable": True, "startedAt": "2026-12-16T08:30:00.000Z", "endedAt": "2026-12-16T10:00:00.000Z"}
DASH = {"tasks": {"total": 10, "open": 6, "dueToday": 1, "overdue": 2, "completedThisWeek": 3},
        "prospects": {"total": 4, "active": 3, "won": 1, "lost": 0, "pipelineValue": 12000, "weightedValue": 6000, "winRate": 50, "byStage": []},
        "followUps": {"dueToday": 1, "overdue": 0, "upcoming": [FOLLOW]}, "time": {"minutesThisWeek": 300}, "revenue": {"wonThisMonth": 2000},
        "todayTasks": [TASK], "recentActivity": []}


def body_of(route: Any, i: int = -1) -> dict[str, Any]:
    return json.loads(route.calls[i].request.content)


# (tool, input, method, path, response) -> each tool must hit exactly this backend route
ROUTES = [
    ("get_dashboard", {}, "GET", "/dashboard", DASH),
    ("list_tasks", {"due": "overdue", "includeDone": False}, "GET", "/tasks", [TASK]),
    ("get_task", {"taskId": "t1"}, "GET", "/tasks/t1", {**TASK, "subtasks": []}),
    ("list_prospects", {"stage": "proposal"}, "GET", "/prospects", [PROSPECT]),
    ("get_prospect", {"prospectId": "p1"}, "GET", "/prospects/p1", PROSPECT),
    ("list_follow_ups", {"status": "overdue"}, "GET", "/follow-ups", [FOLLOW]),
    ("list_projects", {"status": "active"}, "GET", "/projects", [PROJECT]),
    ("list_time_entries", {"from": "2026-12-01", "to": "2026-12-16"}, "GET", "/time-entries", [ENTRY]),
    ("search", {"q": "acme"}, "GET", "/search", {"tasks": [TASK], "prospects": [PROSPECT], "projects": []}),
    ("create_task", {"title": "Send invoice", "dueDate": "2026-12-18"}, "POST", "/tasks", TASK),
    ("update_task", {"taskId": "t1", "priority": "urgent"}, "PATCH", "/tasks/t1", TASK),
    ("complete_task", {"taskId": "t1"}, "PATCH", "/tasks/t1", {**TASK, "status": "done"}),
    ("create_prospect", {"name": "Jane Doe", "company": "Acme"}, "POST", "/prospects", PROSPECT),
    ("update_prospect", {"prospectId": "p1", "value": 7000}, "PATCH", "/prospects/p1", PROSPECT),
    ("move_prospect_stage", {"prospectId": "p1", "stage": "negotiation"}, "PATCH", "/prospects/p1", {**PROSPECT, "stage": "negotiation"}),
    ("log_activity", {"prospectId": "p1", "type": "call", "content": "Talked budget"}, "POST", "/prospects/p1/activities", {"id": "a1", "type": "call", "content": "Talked budget"}),
    ("schedule_follow_up", {"prospectId": "p1", "title": "Check in", "dueAt": "2026-12-18"}, "POST", "/follow-ups", FOLLOW),
    ("complete_follow_up", {"followUpId": "f1"}, "PATCH", "/follow-ups/f1", {**FOLLOW, "done": True}),
    ("create_project", {"name": "Website"}, "POST", "/projects", PROJECT),
    ("update_project", {"projectId": "pr1", "status": "on_hold"}, "PATCH", "/projects/pr1", PROJECT),
    ("start_timer", {"taskId": "t1"}, "POST", "/time-entries/start", {**ENTRY, "endedAt": None}),
    ("stop_timer", {}, "POST", "/time-entries/stop", ENTRY),
    ("log_time", {"minutes": 90, "date": "2026-12-15"}, "POST", "/time-entries", ENTRY),
    ("draft_email", {"prospectId": "p1", "purpose": "follow_up"}, "GET", "/prospects/p1", PROSPECT),
]


@pytest.mark.parametrize("name,args,method,path,response", ROUTES, ids=[r[0] for r in ROUTES])
async def test_tool_hits_contract_route(ctx, backend_mock, name, args, method, path, response) -> None:
    route = backend_mock.route(method=method, path=path).respond(200, json=response)
    outcome = await execute_tool(ctx, name, args)
    assert outcome.ok, outcome.summary
    assert route.called
    assert route.calls[0].request.headers["Authorization"] == "Bearer user-jwt-token"
    assert outcome.summary and "None" not in outcome.summary


async def test_list_query_params_are_forwarded(ctx, backend_mock) -> None:
    route = backend_mock.get("/tasks").respond(200, json=[])
    await execute_tool(ctx, "list_tasks", {"due": "week", "includeDone": True, "q": "logo"})
    params = route.calls[0].request.url.params
    assert params["due"] == "week" and params["includeDone"] == "true" and params["q"] == "logo"


async def test_complete_task_patches_status_done(ctx, backend_mock) -> None:
    route = backend_mock.patch("/tasks/t1").respond(200, json={**TASK, "status": "done"})
    outcome = await execute_tool(ctx, "complete_task", {"taskId": "t1"})
    assert body_of(route) == {"status": "done"}
    assert outcome.summary == "Completed task “Send invoice”"


async def test_create_task_summary_names_title_and_due_date(ctx, backend_mock) -> None:
    backend_mock.post("/tasks").respond(200, json=TASK)
    outcome = await execute_tool(ctx, "create_task", {"title": "Send invoice", "dueDate": "2026-12-18"})
    assert outcome.summary == "Created task “Send invoice” due 2026-12-18"
    assert outcome.data["id"] == "t1"


async def test_move_stage_to_lost_sends_reason(ctx, backend_mock) -> None:
    route = backend_mock.patch("/prospects/p1").respond(200, json={**PROSPECT, "stage": "lost"})
    await execute_tool(ctx, "move_prospect_stage", {"prospectId": "p1", "stage": "lost", "lostReason": "Budget cut"})
    assert body_of(route) == {"stage": "lost", "lostReason": "Budget cut"}


async def test_schedule_follow_up_converts_local_date_to_utc(ctx, backend_mock) -> None:
    from zoneinfo import ZoneInfo
    ctx.tz = ZoneInfo("Europe/Berlin")
    route = backend_mock.post("/follow-ups").respond(200, json=FOLLOW)
    await execute_tool(ctx, "schedule_follow_up", {"prospectId": "p1", "title": "Check in", "dueAt": "2026-12-18", "channel": "call"})
    assert body_of(route) == {"prospectId": "p1", "title": "Check in", "dueAt": "2026-12-18T08:00:00.000Z", "channel": "call"}


async def test_log_time_today_ends_now(ctx, backend_mock) -> None:
    route = backend_mock.post("/time-entries").respond(200, json=ENTRY)
    outcome = await execute_tool(ctx, "log_time", {"minutes": 90, "description": "Design", "billable": True})
    body = body_of(route)
    assert body["startedAt"] == "2026-12-16T08:30:00.000Z" and body["endedAt"] == "2026-12-16T10:00:00.000Z"
    assert body["billable"] is True
    assert outcome.summary.startswith("Logged 1h 30m on 2026-12-16")


async def test_log_time_with_start_time(ctx, backend_mock) -> None:
    route = backend_mock.post("/time-entries").respond(200, json=ENTRY)
    await execute_tool(ctx, "log_time", {"minutes": 45, "date": "2026-12-14", "startTime": "14:15"})
    body = body_of(route)
    assert body["startedAt"] == "2026-12-14T14:15:00.000Z" and body["endedAt"] == "2026-12-14T15:00:00.000Z"


async def test_create_subtasks_inherits_parent_links(ctx, backend_mock) -> None:
    backend_mock.get("/tasks/t1").respond(200, json={**TASK, "subtasks": []})
    created = iter([{**TASK, "id": "s1", "title": "Draft", "parentId": "t1"}, {**TASK, "id": "s2", "title": "Review", "parentId": "t1"}])
    route = backend_mock.post("/tasks").mock(side_effect=lambda req: httpx.Response(200, json=next(created)))
    outcome = await execute_tool(ctx, "create_subtasks", {"parentId": "t1", "subtasks": [{"title": "Draft", "estimateMinutes": 30}, {"title": "Review"}]})
    assert outcome.ok and route.call_count == 2
    first = body_of(route, 0)
    assert first == {"projectId": "pr1", "prospectId": "p1", "title": "Draft", "estimateMinutes": 30, "parentId": "t1"}
    assert "Added 2 subtasks" in outcome.summary


async def test_bulk_update_is_one_atomic_backend_call(ctx, backend_mock) -> None:
    route = backend_mock.post("/tasks/bulk").respond(200, json={"ok": True, "updated": 2, "deleted": 0, "spawned": 1,
                                                                "tasks": [{**TASK, "id": "a"}, {**TASK, "id": "b"}]})
    outcome = await execute_tool(ctx, "bulk_update_tasks", {"taskIds": ["a", "b", "a"], "changes": {"dueDate": "2026-12-20"}})
    assert outcome.ok and route.call_count == 1
    assert body_of(route) == {"ids": ["a", "b"], "action": "update", "patch": {"dueDate": "2026-12-20"}}
    assert outcome.summary == "Updated 2 tasks (dueDate → 2026-12-20); 1 repeating task scheduled again"
    assert outcome.model["spawned"] == 1 and len(outcome.model["updated"]) == 2


async def test_bulk_update_failure_changes_nothing(ctx, backend_mock) -> None:
    backend_mock.post("/tasks/bulk").respond(404, json={"statusCode": 404, "message": "Task not found", "error": "Not Found"})
    outcome = await execute_tool(ctx, "bulk_update_tasks", {"taskIds": ["a"], "changes": {"status": "done"}})
    assert outcome.ok is False and outcome.summary == "Not found: Task not found"


async def test_confirmed_delete_fetches_name_then_deletes(ctx, backend_mock) -> None:
    backend_mock.get("/tasks/t1").respond(200, json=TASK)
    route = backend_mock.delete("/tasks/t1").respond(200, json={"ok": True})
    outcome = await execute_tool(ctx, "delete_task", {"taskId": "t1"})
    assert route.called and outcome.summary == "Deleted task “Send invoice”"


async def test_backend_error_becomes_failed_result(ctx, backend_mock) -> None:
    backend_mock.patch("/tasks/zzz").respond(404, json={"statusCode": 404, "message": "Task not found", "error": "Not Found"})
    outcome = await execute_tool(ctx, "complete_task", {"taskId": "zzz"})
    assert outcome.ok is False and outcome.summary == "Not found: Task not found"


async def test_validation_messages_from_backend_are_joined(ctx, backend_mock) -> None:
    backend_mock.post("/tasks").respond(400, json={"statusCode": 400, "message": ["title must be shorter", "dueDate invalid"], "error": "Bad Request"})
    outcome = await execute_tool(ctx, "create_task", {"title": "x"})
    assert outcome.summary == "Rejected: title must be shorter; dueDate invalid"


async def test_401_marks_session_expired(ctx, backend_mock) -> None:
    backend_mock.get("/dashboard").respond(401, json={"statusCode": 401, "message": "Unauthorized"})
    outcome = await execute_tool(ctx, "get_dashboard", {})
    assert outcome.ok is False and outcome.session_expired is True
    assert "session expired" in outcome.summary.lower()


async def test_connect_error_retries_once_then_fails_cleanly(ctx, backend_mock) -> None:
    route = backend_mock.get("/projects").mock(side_effect=httpx.ConnectError("refused"))
    outcome = await execute_tool(ctx, "list_projects", {})
    assert route.call_count == 2
    assert outcome.ok is False and "unreachable" in outcome.summary


async def test_connect_error_recovers_on_retry(ctx, backend_mock) -> None:
    route = backend_mock.get("/projects").mock(side_effect=[httpx.ConnectError("refused"), httpx.Response(200, json=[PROJECT])])
    outcome = await execute_tool(ctx, "list_projects", {})
    assert outcome.ok and route.call_count == 2


async def test_invalid_input_never_reaches_backend(ctx, backend_mock) -> None:
    route = backend_mock.post("/tasks").respond(200, json=TASK)
    outcome = await execute_tool(ctx, "create_task", {"title": "x", "priority": "asap"})
    assert outcome.ok is False and outcome.summary.startswith("Invalid input") and not route.called


async def test_unknown_tool(ctx) -> None:
    outcome = await execute_tool(ctx, "launch_rockets", {})
    assert outcome.ok is False and "Unknown tool" in outcome.summary


async def test_tool_timeout(ctx, backend_mock) -> None:
    import asyncio

    async def slow(request):
        await asyncio.sleep(1)
        return httpx.Response(200, json=DASH)

    backend_mock.get("/dashboard").mock(side_effect=slow)
    outcome = await execute_tool(ctx, "get_dashboard", {}, timeout=0.05)
    assert outcome.ok is False and "timed out" in outcome.summary


async def test_long_lists_are_capped_for_the_model(ctx, backend_mock) -> None:
    backend_mock.get("/tasks").respond(200, json=[{**TASK, "id": f"t{i}", "title": f"Task {i}"} for i in range(40)])
    outcome = await execute_tool(ctx, "list_tasks", {})
    payload = outcome.model_payload()["result"]
    assert payload["count"] == 40 and len(payload["items"]) == 25 and payload["truncated"] is True
    assert len(outcome.data["items"]) <= 8
    assert "projectName" not in payload["items"][0] and "subtaskCount" not in payload["items"][0]


async def test_plan_day_builds_structured_payload(ctx, backend_mock) -> None:
    tasks = [
        {**TASK, "id": "late", "title": "Overdue fix", "dueDate": "2026-12-10", "priority": "medium", "estimateMinutes": 60},
        {**TASK, "id": "today", "title": "Due today", "dueDate": "2026-12-16", "priority": "low", "estimateMinutes": 30},
        {**TASK, "id": "later", "title": "Someday", "dueDate": None, "priority": "low", "estimateMinutes": 600},
    ]
    backend_mock.get("/dashboard").respond(200, json=DASH)
    backend_mock.get("/tasks").respond(200, json=tasks)
    backend_mock.get("/follow-ups").respond(200, json=[{**FOLLOW, "dueAt": "2026-12-16T15:00:00.000Z"}, {**FOLLOW, "id": "f2", "dueAt": "2026-12-30T09:00:00.000Z"}])
    backend_mock.get("/prospects").respond(200, json=[PROSPECT, {**PROSPECT, "id": "p2", "stage": "won"}])
    outcome = await execute_tool(ctx, "plan_day", {"availableHours": 2})
    plan = outcome.model_payload()["result"]
    assert [t["id"] for t in plan["schedule"]] == ["late", "today"]
    assert plan["schedule"][0]["reason"].startswith("overdue by 6 days")
    assert [t["id"] for t in plan["ifTimeAllows"]] == ["later"]
    assert [f["id"] for f in plan["followUpsDue"]] == ["f1"]
    assert [p["id"] for p in plan["dealsGoingCold"]] == ["p1"]
    assert plan["date"] == "2026-12-16" and plan["availableMinutes"] == 120


async def test_draft_email_returns_facts_not_an_email(ctx, backend_mock) -> None:
    backend_mock.get("/prospects/p1").respond(200, json=PROSPECT)
    outcome = await execute_tool(ctx, "draft_email", {"prospectId": "p1", "purpose": "proposal", "notes": "mention the 2-week timeline"})
    facts = outcome.model_payload()["result"]
    assert facts["purpose"] == "proposal" and facts["recipient"]["name"] == "Jane Doe"
    assert facts["sender"]["name"] == "Ada" and "instructions" in facts
