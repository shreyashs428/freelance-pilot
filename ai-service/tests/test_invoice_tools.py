"""Invoice and receivables tools: routes, bodies, summaries and what the model sees."""

from __future__ import annotations

import json
from typing import Any

import app.agent  # noqa: F401  (the agent still imports with the new tools registered)
from app.tools import execute_tool, get_tool
from app.tools.registry import confirmation_summary

INV = {"id": "i1", "number": "INV-2026-0007", "status": "overdue", "prospectId": "p1", "projectId": "pr1", "projectName": "Portal",
       "clientName": "Dana Ortiz", "clientCompany": "Northwind", "clientEmail": "dana@nw.test", "issueDate": "2026-11-01",
       "dueDate": "2026-11-15", "currency": "EUR", "taxRate": 0, "discount": 0, "subtotal": 1250, "taxAmount": 0, "total": 1250,
       "amountDue": 1250, "daysOverdue": 31, "notes": None, "sentAt": "2026-11-01T10:00:00.000Z", "paidAt": None, "itemCount": 2,
       "billedMinutes": 450, "items": [{"id": "l1", "description": "Route optimiser", "quantity": 7.5, "unitPrice": 100, "amount": 750, "source": "time", "minutes": 450},
                                       {"id": "l2", "description": "Setup", "quantity": 1, "unitPrice": 500, "amount": 500, "source": "manual", "minutes": None}]}
SUMMARY = {"currency": "EUR", "outstanding": 1650, "outstandingCount": 2, "overdue": 1250, "overdueCount": 1, "draftTotal": 0, "draftCount": 0,
           "paidThisMonth": 300, "paidByMonth": [], "unbilled": {"minutes": 120, "amount": 200, "entryCount": 2},
           "byClient": [{"key": "p1", "clientName": "Dana Ortiz", "clientCompany": "Northwind", "prospectId": "p1", "outstanding": 1650,
                         "overdue": 1250, "invoiceCount": 2, "oldestDueDate": "2026-11-15", "maxDaysOverdue": 31}]}


def body_of(route: Any, i: int = -1) -> dict[str, Any]:
    return json.loads(route.calls[i].request.content)


async def test_receivables_combines_summary_and_open_invoices(ctx, backend_mock) -> None:
    summary = backend_mock.get("/invoices/summary").respond(200, json=SUMMARY)
    listing = backend_mock.get("/invoices").respond(200, json=[{**INV, "id": "i2", "status": "sent", "daysOverdue": 0, "total": 400, "dueDate": "2026-12-20"}, INV])
    out = await execute_tool(ctx, "get_receivables", {})
    assert out.ok and summary.called and listing.calls[0].request.url.params["status"] == "outstanding"
    assert out.summary == "1,650 EUR outstanding across 2 invoices (1,250 EUR overdue); 200 EUR of time not invoiced yet"
    model = out.model_payload()["result"]
    assert model["byClient"][0] == {"client": "Northwind", "contact": "Dana Ortiz", "prospectId": "p1", "outstanding": 1650, "overdue": 1250,
                                    "invoices": 2, "maxDaysOverdue": 31, "oldestDueDate": "2026-11-15"}
    # Most overdue first, so the model chases the right invoice.
    assert [v["number"] for v in model["openInvoices"]][0] == "INV-2026-0007"
    assert model["unbilledTime"]["amount"] == 200
    assert out.data["clients"] == [{"name": "Northwind", "outstanding": 1650, "overdue": 1250}]


async def test_receivables_when_nothing_is_owed(ctx, backend_mock) -> None:
    backend_mock.get("/invoices/summary").respond(200, json={**SUMMARY, "outstanding": 0, "outstandingCount": 0, "overdue": 0, "byClient": [], "unbilled": {"minutes": 0, "amount": 0}})
    backend_mock.get("/invoices").respond(200, json=[])
    out = await execute_tool(ctx, "get_receivables", {})
    assert out.summary == "Nobody owes you money right now"


async def test_list_and_get_invoice(ctx, backend_mock) -> None:
    route = backend_mock.get("/invoices").respond(200, json=[INV])
    out = await execute_tool(ctx, "list_invoices", {"status": "overdue", "q": "north"})
    assert route.calls[0].request.url.params["status"] == "overdue" and route.calls[0].request.url.params["q"] == "north"
    assert out.summary == "Found 1 invoice (1,250 EUR outstanding)"
    assert out.model_payload()["result"]["items"][0]["daysOverdue"] == 31
    backend_mock.get("/invoices/i1").respond(200, json=INV)
    one = await execute_tool(ctx, "get_invoice", {"invoiceId": "i1"})
    assert one.summary == "Opened invoice INV-2026-0007 for “Northwind” (overdue, 31 days overdue)"
    items = one.model_payload()["result"]["items"]
    assert items[0] == {"description": "Route optimiser", "quantity": 7.5, "unitPrice": 100, "amount": 750, "fromTime": True}
    assert "fromTime" not in items[1]


async def test_create_invoice_bills_unbilled_time_by_default_for_a_project(ctx, backend_mock) -> None:
    route = backend_mock.post("/invoices").respond(201, json={**INV, "status": "draft", "daysOverdue": 0, "dueDate": "2026-12-30"})
    out = await execute_tool(ctx, "create_invoice", {"projectId": "pr1", "notes": "Thanks"})
    assert body_of(route) == {"projectId": "pr1", "notes": "Thanks", "includeUnbilledTime": True}
    assert out.summary == "Drafted invoice INV-2026-0007 for “Northwind”: 1,250 EUR (2 lines, 7.5h of time), due 2026-12-30"


async def test_create_invoice_with_items_only(ctx, backend_mock) -> None:
    route = backend_mock.post("/invoices").respond(201, json={**INV, "status": "draft", "billedMinutes": 0, "items": [INV["items"][1]]})
    await execute_tool(ctx, "create_invoice", {"prospectId": "p1", "items": [{"description": "Setup", "quantity": 1, "unitPrice": 500}], "taxRate": 19})
    assert body_of(route) == {"prospectId": "p1", "taxRate": 19, "items": [{"description": "Setup", "quantity": 1, "unitPrice": 500}], "includeUnbilledTime": False}


async def test_create_invoice_time_without_scope_is_refused_locally(ctx, backend_mock) -> None:
    route = backend_mock.post("/invoices").respond(201, json=INV)
    out = await execute_tool(ctx, "create_invoice", {"clientName": "Walk-in", "includeUnbilledTime": True})
    assert not out.ok and "projectId or prospectId" in out.summary and not route.called


async def test_mark_paid_converts_local_date(ctx, backend_mock) -> None:
    route = backend_mock.patch("/invoices/i1").respond(200, json={**INV, "status": "paid", "amountDue": 0, "daysOverdue": 0})
    out = await execute_tool(ctx, "update_invoice_status", {"invoiceId": "i1", "status": "paid", "paidAt": "2026-12-15"})
    assert body_of(route) == {"status": "paid", "paidAt": "2026-12-15T12:00:00.000Z"}
    assert out.summary == "Marked invoice INV-2026-0007 for “Northwind” as paid"
    bad = await execute_tool(ctx, "update_invoice_status", {"invoiceId": "i1", "status": "sent", "paidAt": "2026-12-15"})
    assert not bad.ok and len(route.calls) == 1


async def test_mark_sent_reports_when_already_overdue(ctx, backend_mock) -> None:
    backend_mock.patch("/invoices/i1").respond(200, json=INV)
    out = await execute_tool(ctx, "update_invoice_status", {"invoiceId": "i1", "status": "sent"})
    assert out.summary.endswith("as sent (already 31 days overdue)")


async def test_unbilled_time_groups(ctx, backend_mock) -> None:
    route = backend_mock.get("/invoices/unbilled").respond(200, json={"minutes": 150, "amount": 250, "entryCount": 3, "groups": [
        {"projectId": "pr1", "projectName": "Portal", "prospectId": "p1", "prospectName": "Northwind", "minutes": 150, "amount": 250, "entryCount": 3, "rate": 100, "oldestStartedAt": "2026-12-01T09:00:00.000Z"}]})
    out = await execute_tool(ctx, "get_unbilled_time", {"prospectId": "p1"})
    params = route.calls[0].request.url.params
    assert params["entries"] == "false" and params["prospectId"] == "p1"
    assert out.summary == "2.5h of unbilled time worth ~250 EUR across 1 project"
    assert out.model_payload()["result"]["groups"][0]["client"] == "Northwind"


async def test_delete_invoice_is_gated_and_explains_non_drafts(ctx, backend_mock) -> None:
    tool = get_tool("delete_invoice")
    assert tool is not None and tool.requires_confirmation
    backend_mock.get("/invoices/i1").respond(200, json={**INV, "status": "draft"})
    assert await confirmation_summary(ctx, tool, {"invoiceId": "i1"}) == "Delete draft invoice INV-2026-0007 for “Northwind” (1,250 EUR)? Any time on it becomes unbilled again."
    backend_mock.get("/invoices/i2").respond(200, json={**INV, "id": "i2", "status": "paid"})
    assert "must be reverted to draft" in await confirmation_summary(ctx, tool, {"invoiceId": "i2"})
    delete = backend_mock.delete("/invoices/i1").respond(200, json={"ok": True})
    out = await execute_tool(ctx, "delete_invoice", {"invoiceId": "i1"})
    assert out.ok and delete.called


async def test_dashboard_compaction_keeps_invoice_block(ctx, backend_mock) -> None:
    backend_mock.get("/dashboard").respond(200, json={"tasks": {}, "prospects": {}, "followUps": {}, "invoices": {"outstanding": 1650, "overdue": 1250}})
    out = await execute_tool(ctx, "get_dashboard", {})
    assert out.model_payload()["result"]["invoices"] == {"outstanding": 1650, "overdue": 1250}
