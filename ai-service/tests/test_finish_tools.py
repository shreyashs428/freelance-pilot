"""Round 5: timesheet tool, income goal in the dashboard tool, selector routing."""

from __future__ import annotations

from app.tools import REGISTRY, execute_tool
from app.tools.registry import validate_input
from app.tools.selector import ToolSelector

SHEET = {
    "from": "2026-11-01", "to": "2026-11-30", "timezone": "UTC", "currency": "EUR",
    "totals": {"minutes": 750, "billableMinutes": 690, "nonBillableMinutes": 60, "amount": 1380, "entries": 9, "days": 30, "activeDays": 6},
    "byProject": [{"projectId": "pr1", "projectName": "Shop rebuild", "color": "#000000", "clientName": "Acme", "minutes": 690, "billableMinutes": 690, "amount": 1380, "entries": 8},
                  {"projectId": None, "projectName": None, "color": None, "clientName": None, "minutes": 60, "billableMinutes": 0, "amount": 0, "entries": 1}],
    "byTask": [{"taskId": "t1", "taskTitle": "Checkout", "projectName": "Shop rebuild", "minutes": 300}],
    "byDay": [{"date": "2026-11-02", "minutes": 120, "billableMinutes": 120}, {"date": "2026-11-03", "minutes": 0, "billableMinutes": 0}],
    "entries": [], "filters": {"projectId": None, "prospectId": "p1", "billable": "all"},
    "project": None, "client": {"id": "p1", "name": "Sarah Chen", "company": "Acme"},
}


async def test_timesheet_passes_filters_and_summarises(ctx, backend_mock) -> None:
    route = backend_mock.get("/reports/timesheet").respond(200, json=SHEET)
    out = await execute_tool(ctx, "get_timesheet", {"from": "2026-11-01", "to": "2026-11-30", "prospectId": "p1", "billable": "all"})
    assert dict(route.calls[-1].request.url.params) == {"from": "2026-11-01", "to": "2026-11-30", "prospectId": "p1", "billable": "all"}
    assert out.ok
    assert out.summary == "12.5h tracked 2026-11-01 to 2026-11-30 for “Acme” (11.5h billable, 1,380 EUR)"
    assert out.model["byProject"][0] == {"project": "Shop rebuild", "client": "Acme", "hours": 11.5, "billableHours": 11.5, "amount": 1380}
    assert out.model["byProject"][1]["project"] == "No project"
    assert out.model["activeDays"] == [{"date": "2026-11-02", "hours": 2.0}]
    assert out.data == {"minutes": 750, "amount": 1380, "from": "2026-11-01", "to": "2026-11-30"}


async def test_timesheet_with_no_time(ctx, backend_mock) -> None:
    backend_mock.get("/reports/timesheet").respond(200, json={**SHEET, "client": None, "totals": {"minutes": 0, "amount": 0}})
    out = await execute_tool(ctx, "get_timesheet", {})
    assert out.ok and out.summary == "No finished time between 2026-11-01 to 2026-11-30"


def test_timesheet_schema_rejects_unknown_billable_mode() -> None:
    tool = REGISTRY["get_timesheet"]
    assert validate_input(tool, {"billable": "billable"}) == []
    assert validate_input(tool, {"billable": "maybe"})


async def test_dashboard_mentions_the_income_goal(ctx, backend_mock) -> None:
    backend_mock.get("/dashboard").respond(200, json={
        "tasks": {"open": 3, "overdue": 0, "dueToday": 1}, "prospects": {"active": 2, "pipelineValue": 9000}, "followUps": {"dueToday": 0, "overdue": 0},
        "goal": {"month": "2026-12", "target": 8000, "collected": 5200, "invoicedDue": 1800, "pipelineWeighted": 1500, "projected": 8500,
                 "progress": 65, "expectedProgress": 51.6, "remaining": 2800, "daysLeft": 16, "neededPerDay": 175, "status": "on_track"},
    })
    out = await execute_tool(ctx, "get_dashboard", {})
    assert out.summary.endswith("; income goal 5,200 EUR of 8,000 EUR (on track)")
    assert out.model["goal"]["status"] == "on_track"


def test_selector_routes_hours_questions_to_the_timesheet() -> None:
    sel = ToolSelector(list(REGISTRY.values()))
    for message in ("How many hours did I work last month?", "Send me the timesheet for Acme for November"):
        assert "get_timesheet" in sel.select(message).names, message
    assert "get_dashboard" in sel.select("Am I on pace for my monthly income goal?").names
