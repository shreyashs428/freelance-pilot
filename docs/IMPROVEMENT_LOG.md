# Improvement log

One entry per round. Rounds 1–5 add enhancements and features; rounds 6–15 find and fix bugs.

## Round 0: initial build
- Three services built against docs/API_CONTRACT.md: React frontend, NestJS backend, FastAPI agent with hybrid RAG.

## Round 1: Getting paid (invoices, receivables) and UI polish

### Found
- No way to bill clients: tracked billable time and earnings stopped at a number on the dashboard, with no invoices, numbering, tax/discount or due dates.
- Nothing answered "who owes me money?": no record of what was sent, paid or overdue, and no receivables on the dashboard or for the agent.
- Billable time could be billed twice and edited after billing, because entries had no link to what they were billed on.
- The user record had no business details (business name, address, tax ID, payment instructions) or defaults (tax rate, payment terms) to put on an invoice.
- Revenue by month only showed deals won, never money collected.
- The agent had no billing tools, so "draft an invoice for Acme's unbilled time" or "mark INV-… paid" was impossible.
- `round2` rounded half-cent values down through float artefacts (1.5 × 99.99 → 149.98), which matters once amounts are printed on invoices.
- API responses carried no `Cache-Control`, so browsers or proxies could cache per-user data.
- Printing any page printed the sidebar, top bar, launcher and toasts.
- Smaller rough edges: time-log entries and day groups appeared and vanished without animation, the Settings cards popped in at once, and project/prospect pages had no view of billing.

### Changed
- Backend: new `invoices` module (Invoice + InvoiceItem entities, `INV-YYYY-NNNN` numbering per issue year, tax applied after discount, client snapshot, draft → sent → paid with derived `overdue`, transition and draft-only-edit rules, paidAt validation).
- Backend: invoices built from unbilled billable time (explicit `timeEntryIds` or `includeUnbilledTime` for a project/client and period), grouped one line per task at a rate, plus fixed line items; billed entries get `invoiceId`/`invoiceItemId`, are locked (409), and are released when their line is removed or the draft is deleted.
- Backend: `GET /invoices/summary` (outstanding, overdue, paid this month, paid by month, unbilled time, per-client balances) and `GET /invoices/unbilled`; dashboard gains an `invoices` block and `revenue.paidByMonth`.
- Backend: billing profile on the user (`businessName`, `businessAddress`, `taxId`, `paymentInstructions`, `defaultTaxRate`, `paymentTermsDays`) via `PATCH /auth/me`; deleting a prospect/project keeps its invoices.
- Backend: demo data seeds a realistic invoice history (paid, overdue, sent from real time entries, draft) and a business profile; `round2` is now exact half-up; every API response is `Cache-Control: no-store`.
- AI service: 7 new tools (`get_receivables`, `list_invoices`, `get_invoice`, `get_unbilled_time`, `create_invoice` (draft only), `update_invoice_status`, `delete_invoice` with confirmation), compact shapes, prompt rules for money questions, and overdue invoices in the briefing data.
- Frontend: Invoices page with animated summary cards, status tabs with counts, search, "Who owes you" balances, "Ready to bill" per project and an overdue nudge; nav item with overdue badge, `G B` shortcut, "New invoice" in the palette and the New menu.
- Frontend: invoice composer dialog (client/project picker that prefills the client, unbilled-time review with per-entry checkboxes and period, live line preview, line-item editor, tax, discount, dates with payment terms, live totals); doubles as the draft editor.
- Frontend: invoice detail page with a paper-style invoice document (business and client blocks, lines, totals, notes, payment instructions, PAID/OVERDUE stamp), actions (mark sent, record payment with date, revert, edit, delete draft), status timeline and billed time; print rules make it print cleanly (app chrome hidden, A4/Letter friendly).
- Frontend: billing integrated across pages: billed badge and lock on time entries plus "not yet invoiced" in the week summary, unbilled callout and invoices list on project pages, invoices card on prospect pages, Settings "Invoicing" card, dashboard "Getting paid" card and won-vs-collected revenue chart.
- Frontend polish: animated time-log rows and day groups, staggered Settings cards, multi-series chart tooltips with a legend; mock API supports invoices end to end (and migrates older saved mock data).
- Contract and README updated for every new field, route, rule and tool.

### Tests
- Backend unit: 55 passed (8 suites; was 47). Backend e2e: 95 passed (11 suites; was 87), incl. a new invoices suite.
- AI service: 269 passed (was 251).
- Frontend: 93 passed (16 files; was 82), incl. invoice math, the invoice document, two new routes in the smoke test and a project → draft invoice flow against the mock API.
- `npm run build` (backend, frontend) and `npx oxlint` (0 errors, no new warnings) clean; smoke run of backend + AI service with demo data exercised the REST lifecycle and the new agent tools against the live API.
