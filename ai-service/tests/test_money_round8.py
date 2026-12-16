"""Round 8 (bug round 3): money and numbers in what the agent says and in proposals."""

from __future__ import annotations

from app.proposals import PricingItem
from app.tools import execute_tool, get_tool
from app.tools.registry import confirmation_summary

INV = {"id": "i9", "number": "INV-2026-0009", "status": "draft", "prospectId": None, "projectId": None, "projectName": None,
       "clientName": "Dana Ortiz", "clientCompany": "Northwind", "clientEmail": None, "issueDate": "2026-12-01", "dueDate": "2026-12-15",
       "currency": "USD", "taxRate": 0, "discount": 0, "subtotal": 1234.5, "taxAmount": 0, "total": 1234.5, "amountDue": 1234.5,
       "daysOverdue": 0, "notes": None, "sentAt": None, "paidAt": None, "itemCount": 1, "billedMinutes": 0,
       "items": [{"id": "l1", "description": "Work", "quantity": 1, "unitPrice": 1234.5, "amount": 1234.5, "source": "manual", "minutes": None}]}


async def test_invoice_amounts_keep_their_cents_and_their_own_currency(ctx, backend_mock) -> None:
    # The user's profile currency is EUR (conftest); this invoice was issued in USD.
    backend_mock.post("/invoices").respond(201, json=INV)
    out = await execute_tool(ctx, "create_invoice", {"clientName": "Dana Ortiz", "items": [{"description": "Work", "quantity": 1, "unitPrice": 1234.5}]})
    assert out.summary.startswith("Drafted invoice INV-2026-0009 for “Northwind”: 1,234.50 USD")

    backend_mock.get("/invoices/i9").respond(200, json=INV)
    text = await confirmation_summary(ctx, get_tool("delete_invoice"), {"invoiceId": "i9"})
    assert "(1,234.50 USD)" in text


async def test_small_receivables_are_not_rounded_to_zero(ctx, backend_mock) -> None:
    summary = {"currency": "EUR", "outstanding": 0.4, "outstandingCount": 1, "overdue": 0.4, "overdueCount": 1, "draftTotal": 0, "draftCount": 0,
               "paidThisMonth": 0, "paidByMonth": [], "unbilled": {"minutes": 0, "amount": 0, "entryCount": 0}, "byClient": []}
    backend_mock.get("/invoices/summary").respond(200, json=summary)
    backend_mock.get("/invoices").respond(200, json=[])
    out = await execute_tool(ctx, "get_receivables", {})
    assert out.summary == "0.40 EUR outstanding across 1 invoice (0.40 EUR overdue)"


async def test_whole_amounts_still_read_without_decimals(ctx, backend_mock) -> None:
    backend_mock.get("/invoices").respond(200, json=[{**INV, "status": "sent", "total": 1250, "amountDue": 1250, "currency": "EUR"}])
    out = await execute_tool(ctx, "list_invoices", {})
    assert out.summary == "Found 1 invoice (1,250 EUR outstanding)"


def test_proposal_hours_keep_quarter_hours_and_prices_parse_european_formats() -> None:
    assert PricingItem.model_validate({"description": "Kickoff", "amount": 25, "hours": 0.25}).hours == 0.25
    assert PricingItem.model_validate({"description": "Build", "amount": "€ 1.200,50"}).amount == 1200.5
    assert PricingItem.model_validate({"description": "Build", "amount": "$1,200.50"}).amount == 1200.5
    assert PricingItem.model_validate({"description": "Build", "amount": "1.250.000"}).amount == 1250000
    assert PricingItem.model_validate({"description": "Build", "amount": "12,5"}).amount == 12.5
