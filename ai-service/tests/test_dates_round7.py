"""Round 7 (bug round 2): dates and time zones in the agent and its tools."""

from __future__ import annotations

import json
from datetime import datetime
from zoneinfo import ZoneInfo

import httpx
import pytest

from app.agent import Agent, HistoryItem
from app.backend_client import BackendClient
from app.timeutil import localize_timestamps
from app.tools import execute_tool
from app.tools.base import ToolContext, UserProfile
from tests.conftest import BASE, TOKEN, FakeProvider, collect, text_turn, tool_turn

KOLKATA = ZoneInfo("Asia/Kolkata")
NEW_YORK = ZoneInfo("America/New_York")


@pytest.fixture
async def kolkata_ctx(backend_mock):
    async with httpx.AsyncClient() as http:
        # 07:30 on Wednesday 16 Dec in Kolkata (02:00 UTC).
        now = datetime(2026, 12, 16, 7, 30, tzinfo=KOLKATA)
        yield ToolContext(backend=BackendClient(BASE, TOKEN, http=http), user=UserProfile(name="Asha", timezone="Asia/Kolkata", currency="INR"), tz=KOLKATA, now=now)


def test_localize_timestamps_rewrites_utc_strings_only() -> None:
    payload = {
        "dueAt": "2026-12-17T03:30:00.000Z",
        "items": [{"startedAt": "2026-12-17T01:00:00Z", "dueDate": "2026-12-17"}],
        "note": "call at 2026-12-17T03:30:00.000Z",  # free text is not a timestamp value
        "withOffset": "2026-12-17T09:00:00+05:30",
        "n": 3,
    }
    out = localize_timestamps(payload, KOLKATA)
    assert out["dueAt"] == "2026-12-17T09:00+05:30"
    assert out["items"][0] == {"startedAt": "2026-12-17T06:30+05:30", "dueDate": "2026-12-17"}
    assert out["note"] == payload["note"] and out["withOffset"] == payload["withOffset"] and out["n"] == 3
    # An 8 pm follow-up in New York is 01:00 UTC the next day: the model must see the 16th.
    assert localize_timestamps("2026-12-17T01:00:00.000Z", NEW_YORK) == "2026-12-16T20:00-05:00"


async def test_agent_shows_tool_timestamps_in_the_users_local_time(kolkata_ctx, backend_mock) -> None:
    backend_mock.get("/follow-ups").respond(200, json=[
        {"id": "f1", "title": "Call Ravi", "prospectName": "Ravi", "prospectId": "p1", "channel": "call", "dueAt": "2026-12-17T03:30:00.000Z", "done": False},
    ])
    p = FakeProvider("claude", [tool_turn(("c1", "list_follow_ups", {})), text_turn("Tomorrow at 09:00.")])
    await collect(Agent(providers=[p], ctx=kolkata_ctx).run([HistoryItem("user", "when do I call Ravi?")]))
    sent = p.calls[1][-1].tool_results[0].content
    assert "2026-12-17T09:00+05:30" in sent and "03:30" not in sent
    assert "local time" in p.systems[0]


async def test_log_activity_reports_an_unreadable_time_instead_of_crashing(ctx, backend_mock) -> None:
    route = backend_mock.post("/prospects/p1/activities").respond(200, json={"id": "a1", "type": "call"})
    out = await execute_tool(ctx, "log_activity", {"prospectId": "p1", "type": "call", "content": "Chat", "occurredAt": "last tuesday"})
    assert not out.ok and "Internal error" not in out.summary and "YYYY-MM-DD" in out.summary
    out = await execute_tool(ctx, "log_activity", {"prospectId": "p1", "type": "call", "content": "Chat", "occurredAt": "2026-02-30"})
    assert not out.ok and "Internal error" not in out.summary
    assert not route.called


async def test_paid_today_before_noon_is_not_sent_as_a_future_time(kolkata_ctx, backend_mock) -> None:
    route = backend_mock.patch("/invoices/i1").respond(200, json={"id": "i1", "number": "INV-2026-0001", "status": "paid", "clientName": "Acme"})
    out = await execute_tool(kolkata_ctx, "update_invoice_status", {"invoiceId": "i1", "status": "paid", "paidAt": "2026-12-16"})
    assert out.ok
    paid_at = json.loads(route.calls.last.request.content)["paidAt"]
    assert paid_at == "2026-12-16T02:00:00.000Z"  # now, not noon (06:30 UTC) which the backend would refuse
    # An earlier day still means noon local time.
    await execute_tool(kolkata_ctx, "update_invoice_status", {"invoiceId": "i1", "status": "paid", "paidAt": "2026-12-15"})
    assert json.loads(route.calls.last.request.content)["paidAt"] == "2026-12-15T06:30:00.000Z"
