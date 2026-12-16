"""Round 14 (bug round 9): what the agent tools send and read matches what the backend does."""

from __future__ import annotations

from app.tools import execute_tool

TASK = {"id": "t1", "title": "Write copy", "status": "todo", "priority": "medium", "dueDate": None, "projectId": None, "prospectId": None}


async def test_list_tasks_leaves_done_tasks_out_unless_asked(ctx, backend_mock) -> None:
    # The backend lists done tasks by default; the tool's description promises they are left out unless includeDone is true.
    route = backend_mock.get("/tasks").respond(200, json=[TASK])
    await execute_tool(ctx, "list_tasks", {})
    assert route.calls.last.request.url.params.get("includeDone") == "false"

    await execute_tool(ctx, "list_tasks", {"includeDone": True})
    assert route.calls.last.request.url.params.get("includeDone") == "true"

    await execute_tool(ctx, "list_tasks", {"status": "done"})
    assert "includeDone" not in route.calls.last.request.url.params


def _summary(**over):
    base = {"currency": "USD", "outstanding": 0, "outstandingCount": 0, "overdue": 0, "overdueCount": 0, "draftTotal": 0, "draftCount": 0,
            "paidThisMonth": 0, "paidByMonth": [], "unbilled": {"minutes": 0, "amount": 0, "entryCount": 0}, "byClient": [], "otherCurrencies": []}
    base.update(over)
    return base


OPEN_EUR = {"id": "i1", "number": "INV-2026-0001", "status": "sent", "clientName": "Dana", "clientCompany": "Northwind", "currency": "EUR",
            "issueDate": "2026-11-01", "dueDate": "2026-12-01", "total": 1200, "amountDue": 1200, "daysOverdue": 15}


async def test_receivables_in_another_currency_are_not_reported_as_nothing_owed(ctx, backend_mock) -> None:
    summary = _summary(otherCurrencies=[{"currency": "EUR", "outstanding": 1200, "overdue": 1200, "paidThisMonth": 0, "invoiceCount": 1}])
    backend_mock.get("/invoices/summary").respond(200, json=summary)
    backend_mock.get("/invoices").respond(200, json=[OPEN_EUR])
    out = await execute_tool(ctx, "get_receivables", {})
    assert out.summary == "1,200 EUR across 1 invoice (1,200 EUR overdue) outstanding"
    assert out.model["otherCurrencies"] == [{"currency": "EUR", "outstanding": 1200, "overdue": 1200, "invoices": 1}]
    # Each open invoice carries its own currency, so the model never reads 1,200 as dollars.
    assert out.model["openInvoices"][0]["currency"] == "EUR"


async def test_receivables_add_other_currencies_after_the_headline(ctx, backend_mock) -> None:
    summary = _summary(outstanding=500, outstandingCount=1,
                       otherCurrencies=[{"currency": "EUR", "outstanding": 1200, "overdue": 0, "paidThisMonth": 0, "invoiceCount": 2},
                                        {"currency": "GBP", "outstanding": 0, "overdue": 0, "paidThisMonth": 80, "invoiceCount": 1}])
    backend_mock.get("/invoices/summary").respond(200, json=summary)
    backend_mock.get("/invoices").respond(200, json=[])
    out = await execute_tool(ctx, "get_receivables", {})
    assert out.summary == "500 USD outstanding across 1 invoice, plus 1,200 EUR across 2 invoices"
    assert [o["currency"] for o in out.model["otherCurrencies"]] == ["EUR", "GBP"]


async def test_receivables_with_nothing_owed_anywhere(ctx, backend_mock) -> None:
    backend_mock.get("/invoices/summary").respond(200, json=_summary())
    backend_mock.get("/invoices").respond(200, json=[])
    out = await execute_tool(ctx, "get_receivables", {})
    assert out.summary == "Nobody owes you money right now"
    assert "otherCurrencies" not in out.model

