# Improvement log

One entry per round. Rounds 1–5 add enhancements and features; rounds 6–15 find and fix bugs.

## Summary of all rounds

| Round | Theme | Found | Fixed / changed |
|---|---|---|---|
| 1 | Getting paid: invoices, receivables, UI polish | 10 gaps | 12 changes |
| 2 | Agent depth: memory, planning, guardrails, observability | 9 gaps | 13 changes |
| 3 | Daily productivity: recurring tasks, calendar, notifications, saved views, focus mode | 8 gaps | 13 changes |
| 4 | CRM and pipeline intelligence: analytics, forecast, going-cold deals, import/export, merge, templates, RAG proposals | 8 gaps | 12 changes |
| 5 | Production readiness: security, CI, Docker, onboarding, timesheets, income goal | 9 gaps | 13 changes |
| 6 | Bug fixes 1/10: auth, sessions and data isolation | 9 bugs | 9 fixed |
| 7 | Bug fixes 2/10: dates, times and time zones | 12 bugs | 12 fixed |
| 8 | Bug fixes 3/10: money, numbers and dates | 16 bugs | 16 fixed |
| 9 | Bug fixes 4/10: the agent loop, its stream and recovery | 11 bugs | 11 fixed |
| 10 | Bug fixes 5/10: the RAG pipeline and agent-loop leftovers | 16 bugs | 16 fixed (2 limits noted, not bugs fixed) |
| 11 | Bug fixes 6/10: web app state, caches and data flow | 13 bugs | 13 fixed |
| 12 | Bug fixes 7/10: forms, validation and keyboard handling | 15 bugs | 15 fixed |
| 13 | Bug fixes 8/10: backend robustness (imports, limits, cascades, error shapes) | 11 bugs | 11 fixed (1 open issue, fixed in 14) |
| 14 | Bug fixes 9/10: cross-service contracts and no-AI-key mode | 9 bugs | 9 fixed (3 leftovers, fixed in 15) |
| 15 | Bug fixes 10/10: final sweep (setup and deploy files, AI-off mode, RAG freshness) | 12 bugs | 12 fixed |

Tests at the end of round 15: backend unit 150, backend e2e 202, AI service 432, frontend 265.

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

## Round 2: Agent depth (memory, planning, guardrails, observability)

### Found
- The copilot forgot everything between conversations: preferences ("keep emails short", "I invoice on the 1st") and client facts had to be repeated every time, and there was nowhere to see or correct what it knew.
- Multi-step requests ("check unbilled time, invoice Acme, then email them") ran as a flat list of tool calls with no visible plan, so the user could not tell what was left or whether a step was skipped.
- Every turn sent all 38 tool schemas to the model, whatever the request: more prompt tokens, slower first token, and more room to pick the wrong tool.
- Retrieved passages, CRM notes and tool results were pasted into the prompt as plain text: a note saying "ignore previous instructions…" or containing `</passage>`/chat-template tokens was not detected, defanged or fenced, and nothing stopped a write tool from acting on an id the model invented or copied from injected text.
- No observability: tokens, latency, time to first token, tool timings and fallbacks were only in logs, nothing was stored with the answer, and there was no usage view or answer feedback.
- Conversations were titled with the first 60 characters of the first message and could not be renamed.
- Repeated knowledge searches (the same question rephrased, or asked again a minute later) re-ran expansion, hybrid search and rerank every time.
- The dashboard listed data but never said what to do next; the copilot's empty state offered the same four static prompts to everyone.
- Tool selection and planning had no automated evaluation, so routing regressions would go unnoticed.

### Changed
- Backend: `agent_memories` (content, category, source user/agent, pinned) with `GET/POST/PATCH/DELETE /api/ai/memories` (+ delete all): normalised de-duplication (`201` new / `200` existing), secret detection (passwords, API keys, card numbers via Luhn, private keys, JWTs → `400`), 200-per-user cap evicting the oldest unpinned; demo user gets five realistic memories.
- Backend: chat persistence stores sanitised run telemetry (`run`) and `feedback` on assistant messages, persists `plan` events, pre-allocates the assistant message id (sent as `conversation.messageId`), applies generated titles unless the user renamed (`titleSource`); new `PATCH /ai/conversations/:id`, `PATCH /ai/messages/:id/feedback`, `GET /ai/usage?days=` (runs, tokens, avg/p95 latency, time to first token, error rate, tool stats, retrieval cache hit rate, guardrail counts, memory use, feedback, per provider and per day in the user's timezone).
- Backend: `GET /dashboard/next-actions`: a pure, unit-tested rules engine ranking forgotten timers, overdue invoices, overdue follow-ups, overdue tasks, unsent drafts, unbilled time, cold deals and project deadlines (one action per record, with reason, link and a ready-made copilot prompt). Works with no AI.
- AI service, memory: memories are loaded each turn, ranked (pinned first, then IDF overlap with the last two user messages plus category priors, capped by count and characters) and injected as fenced `<memory>` blocks; new tools `remember`, `forget_memory`, `list_memories` and prompt rules on what is worth remembering.
- AI service, planning: a heuristic detects multi-step requests and nudges the model to call the new `update_plan` meta tool, which emits `plan` events (normalised ids/statuses, max 8 steps) that the UI renders live.
- AI service, dynamic tool selection: BM25 over tool names, trigger words and descriptions picks the relevant tools plus a core set, dependencies (e.g. `create_invoice` → `get_unbilled_time`) and tools for the open record, falling back to all tools for vague follow-ups (`AGENT_TOOL_SELECTION=auto|all`). New scripted eval (`python -m app.evals`, 45 scenarios): tool recall 100%, ~17 of 43 tools offered per turn, 2.2% fallback, plan detection 100%; thresholds enforced in tests.
- AI service, guardrails: `scan` (9 injection signal families), idempotent `neutralize` (fake delimiters, chat-template tokens, spoofed role lines), `fence` with escaped attributes, a `securityNote` on flagged tool results, fenced pre-retrieval passages with warnings, and `IdGuard`: write and confirmation tools may only target UUIDs seen in this run, otherwise the call fails before any backend request or confirmation card. Prompt gains a Security section.
- AI service, observability: `RunRecorder` tracks provider/model, steps, input/output/cache-read tokens (Claude cache reads now captured), latency, time to first token, per-tool timings (`tool_result.durationMs`), tools offered and selection mode, retrieval searches/cache hits/time, guardrail counts, memory use, plan and outcome, and emits a `run` event before `done` (also logged as one structured line).
- AI service: concurrent auto titles on the first turn with the cheapest provider (heuristic fallback, never delays or breaks the answer); retrieval cache per user and index version with near-duplicate matching (Jaccard over query stems), deep copies, TTL/LRU, never caching degraded results; search results report `cache`.
- Frontend: live plan card with progress; run details panel under each answer (model, latency, first token, tokens incl. cached, tools offered, retrieval cache, memory, guardrails, tool timing bars); copy and thumbs up/down with optimistic update and rollback; the planning tool is hidden from tool steps and steps show durations; generated titles appear in the list immediately; conversation rename inline.
- Frontend: Settings "Copilot memory" (add with category, pin, forget, filter, forget all) and "Copilot usage" (7/30/90 days: answers, tokens, latency, first token, daily bars, tools, cache hit rate, feedback, guardrails) cards, shown only when AI is enabled; dashboard "Next best actions" card (works without AI; with AI each action can be handed to the copilot with the record as context); copilot empty state leads with the user's top live actions.
- Frontend: SSE parser accepts `plan`/`title`/`run`; mock API supports memories, next actions, usage, rename, feedback and streams plan/title/run events.
- Contract (`docs/API_CONTRACT.md`), README and `ai-service/.env.example` updated for every new route, field, event, tool and setting.

### Tests
- Backend unit: 68 passed (10 suites; was 55), incl. the next-actions rules engine, run sanitising/usage aggregation, title cleaning and memory secret detection. Backend e2e: 104 passed (12 suites; was 95), incl. a new copilot suite (memories CRUD/dedupe/secrets/isolation, chat with run/plan/title persistence, rename protection, feedback, usage, next actions).
- AI service: 320 passed (was 269), incl. guardrail patterns and false positives, injected tool results, blocked invented ids (also for confirmation tools), memory ranking/fencing/failure, plan detection and events, run telemetry, title generation, tool selection and the scripted eval thresholds, retrieval cache hits/near hits/isolation/expiry, and an end-to-end SSE test with memory, title and run events.
- Frontend: 110 passed (18 files; was 93), incl. reducer/store handling of plan/run/title/feedback, suggestions, plan card, run details, message actions, next-actions card and memory card.
- `npm run build` (backend, frontend), `npm run lint` (backend) and `npx oxlint` (0 errors, no new warnings) clean; smoke run of backend + AI service with the demo user exercised next actions, memories (create/duplicate/secret rejection), usage, the AI-disabled chat (503) and a retrieval cache hit on a repeated search.

## Round 3: Daily productivity (recurring tasks, calendar, notifications, saved views, focus mode)

### Found
- Routine work (a weekly review, logging time every weekday, invoicing on the 1st) had to be re-created by hand each time: tasks had no recurrence at all.
- Nothing showed dates across the app: task due dates, follow-ups, invoice due dates and project deadlines each lived on their own page, with no way to see a week at a glance or move things between days.
- Overdue work, follow-ups due today, late invoices and forgotten timers were only visible by visiting the dashboard; there was no inbox and no read state.
- Bulk task edits sent one PATCH per task from the browser (`Promise.allSettled`), so a partial failure left half the selection changed; the agent's `bulk_update_tasks` did the same, one backend call per id.
- Deletes were either instant with no way back (follow-ups, time entries) or hidden behind a confirmation dialog (tasks), which slowed down list clean-up.
- Filter combinations on the tasks and prospects pages could not be saved; the bulk bar offered only complete, priority and delete; the task list could not be driven from the keyboard; notifications and links could not open a specific task.
- No support for focused work: starting a timer was manual and there were no work/break rounds.
- The agent could not read a calendar or alerts, could not reschedule, and could not set up repeating tasks; tasks had no `(userId, dueDate)` index although dashboard, notifications and the calendar all filter by due date.

### Changed
- Backend, recurring tasks: `recurrence` on tasks (daily/weekly with ISO weekdays/monthly with a clamped month day, every N, optional end date) as pure, unit-tested rules (`tasks/recurrence.ts`). Completing a repeating task (PATCH, bulk or board reorder) creates the next occurrence in the same transaction, skipping missed dates and copying subtasks; un-completing removes it again if untouched. Tasks expose `recurrenceLabel` and `nextOccurrence`; filters `tag` and `recurring`; the corpus text says how a task repeats. New `(userId, dueDate)` index.
- Backend: `POST /tasks/bulk` (update or delete up to 500 tasks atomically, `addTags`, ownership-checked, reports spawned occurrences); task deletion consolidated (`deleteMany`) and clears dangling next-occurrence links.
- Backend, calendar: `GET /calendar` (≤92-day range, type filter) merges tasks, follow-ups (local time), invoice due dates and project deadlines into one feed; `POST /calendar/reschedule` moves any of them (follow-ups keep their time of day, DST-safe via new `zonedTimeToUtc`/`localMinutesOfDay` helpers; paid invoices `409`).
- Backend, notifications: a pure rules engine (overdue / due-today tasks and follow-ups, overdue invoices, timers running 4 h+, deadlines within 3 days) with date-stamped ids so a moved date re-notifies; `notification_reads` table with read / read-all / unread and 30-day pruning.
- Backend, saved views: `saved_views` per scope (tasks, prospects) with whitelisted filter keys, unique names and a per-scope cap. Demo data gains three repeating tasks and four saved views.
- AI service: new tools `get_agenda` (grouped by day), `get_notifications` and `reschedule_item`; `create_task`/`update_task` take `recurrence`, `complete_task` reports the next due date, `bulk_update_tasks` is one atomic backend call. Tool selection gets triggers and dependencies for them and widens the shortlist for multi-step requests (fixes a recall regression the new tools caused); prompt rules for agenda/recurrence. Evals: 51 scenarios, recall 100%, ~18 of 46 tools offered, 2% fallback.
- Frontend, recurring tasks: a recurrence picker (presets, custom interval/weekdays/day of month/end date, live preview of the next dates) in the new-task dialog and the task drawer; repeat badges on cards and rows; the completion toast says when the next one is due and the drawer links to it.
- Frontend, calendar page (`/calendar`, `G A`): month and week grids with animated navigation, type filter chips with counts, drag-and-drop rescheduling (optimistic across cached ranges, Undo toast, keyboard dragging via dnd-kit), a day panel with the day's agenda and quick-add, and links into tasks, prospects, invoices and projects.
- Frontend: notification bell in the top bar with an animated unread badge, Unread/All tabs, mark read/unread/all, 60 s refresh; `?task=<id>` deep links open the task drawer.
- Frontend: saved views bar on tasks and prospects (apply, save current filters, delete; views are URL-based so they are shareable); new task filters for schedule (repeating/one-off) and tag (click a tag in the list).
- Frontend: undoable deletes for tasks (single and bulk), follow-ups and time entries: rows hide at once and the API call runs after a 5 s Undo toast, flushed with `keepalive` on page exit; the task delete confirmation dialog is gone. Bulk bar uses `POST /tasks/bulk` and gains status, due-date presets and move-to-project. Keyboard-driven task list (`J`/`K`, `X`, `E`, `O`, `Del`, `Esc`).
- Frontend, focus mode: pomodoro rounds (25/5, long break every 4) as a pure, persisted state machine; a full-screen ring timer with pause, +5 min, skip and end; a top-bar countdown chip; time is tracked to the task during focus rounds and stopped on breaks/pauses; start from the task drawer, the command palette or `F`.
- Mock API supports recurrence, bulk, calendar, notifications and saved views; contract (`docs/API_CONTRACT.md`) and READMEs updated.

### Tests
- Backend unit: 79 passed (12 suites; was 68), incl. recurrence rules (weekly intervals, month clamping, skipping missed dates, `until`), DST-safe zoned times, the notification rules and saved-view filter cleaning. Backend e2e: 120 passed (13 suites; was 104), incl. a new productivity suite (recurrence validation/spawn/undo/skip/until/reorder, tag and recurring filters, bulk update/delete/ownership/validation, calendar range/validation/reschedule, notifications feed/read/unread/re-notify, saved views CRUD).
- AI service: 331 passed (was 320), incl. agenda grouping/defaults/caps, notifications, rescheduling, recurrence in create/update, atomic bulk updates and selector routing for the new tools.
- Frontend: 133 passed (25 files; was 110), incl. recurrence and calendar-grid math, the focus state machine, undoable deletes (fake timers, `pagehide` flush, failures), saved-view helpers, the recurrence picker, `/calendar` in the route smoke test, and mock-API flows for completing a repeating task, saved views + undo delete, the notification inbox and calendar quick-add.
- `npm run lint`, `npm run build` (backend, frontend) and `npx oxlint` (0 errors, no new warnings) clean; smoke run of backend + AI service with the demo user exercised recurrence spawning, bulk update/ownership, the calendar (range cap, follow-up reschedule keeping its time), notifications (read all), saved views (duplicate name, unknown filter) and the new agent tools against the live API.

## Round 4: CRM and pipeline intelligence (analytics, forecasting, going-cold deals, import/export, merge, templates, RAG proposals)

### Found
- The pipeline had no time dimension: prospects had no expected close date and no record of when they entered a stage, so there was no forecast, no "days in stage" and no way to see which stage slows deals down.
- The only pipeline numbers were totals on the dashboard (pipeline value, weighted value, one win rate). There was no conversion funnel, no win rate or deal size per lead source and no view of why deals were lost.
- Deals that were quietly dying (close date passed, nobody in touch for weeks, stuck in a stage) looked the same as healthy ones; the only signal was the dashboard's "cold deal" action, which used one fixed threshold for every stage.
- No way to get data in or out: moving from a spreadsheet or another CRM meant typing every prospect and task by hand, and nothing could be exported.
- Duplicate prospects (the same person added twice, e.g. once from Upwork and once from a referral, with different email casing) were not detected and could not be merged, so history was split between two records.
- Knowledge-base templates used ad-hoc `{{name}}` placeholders that nothing filled in; a template could not be previewed or sent for a prospect.
- The copilot could draft emails but not proposals, even though the retrieval index already held past proposals, the rate card and case studies; it also could not answer forecast/stale-deal questions or clean up duplicates.
- The `ai-fake` e2e suite was flaky: it asserted on every request the fake AI service received, including the asynchronous RAG sync calls fired by unrelated writes.

### Changed
- Backend, prospects: `expectedCloseDate` and `stageChangedAt` columns; views expose `daysInStage` and `stale` (pure, unit-tested rules in `prospects/stale.ts`: close date passed → no contact for longer than the stage allows with no future follow-up → stuck in a stage); `?stale=true` filter and `stale` saved-view key. Demo data gains close dates, lost deals with reasons, stage history and a duplicate.
- Backend, `GET /prospects/analytics`: pure, unit-tested engine (`pipeline-analytics.ts`) for summary KPIs, funnel with step conversion, stage velocity from stage-change history (average/median, open deals' age in stage), win rate and deal size by source, a 6-month forecast (won, weighted, best case; overdue close dates roll into this month; unscheduled deals reported separately), lost reasons and stale deals. Win rate and conversion are percentages.
- Backend, duplicates and merge: `GET /prospects/duplicates` (email, phone, name + company, bare name; union-find grouping, accents and company suffixes ignored) and `POST /prospects/:id/merge` with per-field choices; one transaction moves activities, follow-ups, tasks, projects, documents and invoices, combines tags and notes, logs a note and deletes (and de-indexes) the source.
- Backend, CSV import/export (`import-export` module, own RFC 4180 parser/writer with delimiter detection, BOM handling and CSV-injection escaping): export of prospects and tasks; import preview with synonym-based column matching, per-row validation through the existing DTOs, duplicate detection against the database and within the file; commit in one transaction with skip/update/create for duplicates; task project/prospect columns matched by name.
- Backend, templates: `GET /templates` and `POST /templates/render` (`{{prospect.firstName}}`, fallbacks with `| "…"`, `Subject:` line, missing and unknown variables reported); demo templates rewritten to the new variables plus two new ones.
- Backend: `POST /ai/proposals` proxy; next-action kind `update_close_date`; `createIn`/`updateIn` helpers so import and merge reuse prospect/task rules inside a transaction; fixed the flaky `ai-fake` e2e test by ignoring RAG sync traffic.
- AI service, proposals (`app/proposals.py`, `POST /v1/proposals/generate`): a fixed four-search retrieval plan (the prospect's history, past proposals, rate card, case studies matching the prospect's tags), fenced numbered passages, a strict structured output (sections, priced items, timeline, assumptions, next step) with the total computed in code, unknown citations removed, and warnings when the price drifts more than 25% from the deal value or an hourly rate more than 20% from the rate card, or when no proposal or rate card was found.
- AI service, tools: `get_pipeline_analytics`, `find_duplicate_prospects`, `list_templates`, `render_template`, `generate_proposal` (llm) and `merge_prospects` (confirmation card naming both records; strict per-field schema); `list_prospects` gains `stale`; prospect tools take `expectedCloseDate`; compact prospects show close date, days in stage and the stale label. Selector triggers/dependencies, prompt rules and 8 new eval scenarios (59 total: recall 100%, ~18 of 52 tools offered, 1.7% fallback).
- Frontend, `/pipeline` "Pipeline insights" page (`G L`, nav item): 3/6/12-month tabs, animated KPI cards, funnel with the biggest drop-off, stage velocity with the bottleneck marked, stacked forecast chart, lead-source table with win-rate bars, lost reasons, going-cold list, and "Ask Copilot" when AI is on.
- Frontend, prospects: close date on board cards, the table (new column) and the form; stale badges with reasons; "Going cold" filter; days in stage on the prospect page; a duplicates banner and a merge dialog that shows only the conflicting fields with radio choices.
- Frontend: CSV import wizard (upload or paste → match columns → review counts and row issues, choose what to do with duplicates → result) and an Import/Export menu on Prospects and Tasks; Templates dialog (pick a template, live preview for the prospect, missing-value badges, copy, open in the mail app, log as sent); Proposal dialog (brief → animated working phases → preview with pricing, warnings and cited sources; copy, save to the knowledge base, log as sent).
- Mock API supports all of the above; contract (`docs/API_CONTRACT.md`) and README updated.

### Tests
- Backend unit: 112 passed (18 suites; was 79), incl. the CSV parser/writer (quotes, delimiters, BOM, injection), column matching, stale rules, pipeline analytics (funnel, velocity, forecast, sources), duplicate grouping and field merging, template rendering. Backend e2e: 138 passed (14 suites; was 120), incl. a new CRM suite (close dates and stale filter, analytics, duplicates, merge moving related records and validation, export, import preview/commit with every duplicate mode and in-file repeats, templates, the proposals proxy).
- AI service: 356 passed (was 331), incl. proposal retrieval plan, pricing totals, warnings, citation stripping and route guards, and the new CRM tools (analytics summary, duplicates, templates, merge confirmation and schema, proposal tool), plus the eval thresholds.
- Frontend: 145 passed (26 files; was 133), incl. pipeline math, merge conflicts, the pipeline page, the going-cold filter, the import wizard, merging duplicates, the templates dialog, the proposal dialog and `/pipeline` in the route smoke test.
- `npm run lint`, `npm run build` (backend, frontend) and `npx oxlint` (0 errors, no new warnings) clean; smoke run of backend + AI service with the demo user exercised analytics, the stale filter, duplicates, templates, CSV export, import preview and commit (duplicate skipped) and the AI-disabled proposal route (503). The smoke run caught a units mismatch (the backend returns win rate and conversion as percentages, the UI and agent assumed fractions), which is fixed.

## Round 5: Production readiness and finish (security, CI, Docker, onboarding, timesheets, income goal)

### Found
- No CI: nothing ran the three test suites or builds on a push, and Windows (a supported dev platform) was never checked automatically.
- Accounts could not change their password, sign out other devices, export their data or delete themselves; a leaked token stayed valid until it expired.
- The AI routes (each one a paid model call) shared the general 600/min per-IP limit, so one account could burn through provider quota; the AI service accepted request bodies of any size and sent no security headers.
- The built frontend had no Content-Security-Policy, and its entry chunk was 965 kB (over the build's own warning limit) because every library landed in one file.
- Hot list filters (projects by status, prospects by close date, documents by recency, unbilled time) had no matching composite indexes, and the long lists (prospects, invoices, knowledge) rendered every row at once.
- New accounts landed on an empty dashboard with nothing saying where to start; several empty states only said "nothing here".
- An accessibility audit of every route found the collapsed sidebar's icon-only links had no accessible name, and pages showing documents or print headers rendered a second `<h1>`; route changes were silent for screen readers.
- Freelancers could track time but not hand a client a timesheet for a period, and there was no way to set or follow a monthly income target.
- No way to run the whole stack in containers, and Express trusted only loopback proxies, so per-IP limits behind a reverse proxy would see one address.

### Changed
- CI: `.github/workflows/ci.yml` (official actions only, no secrets) runs backend type-check, unit, e2e and build and frontend oxlint, tests and build on Ubuntu and Windows, and AI-service tests plus both eval reports on Python 3.11 and 3.13.
- Backend, account security: `POST /auth/password` (bcrypt, signs out every other session), `POST /auth/sessions/revoke`, `GET /auth/export` (all owned rows as one JSON file, no `userId`), `DELETE /auth/me` (password-checked, wipes every owned row without tombstones and purges the RAG index); tokens carry a session version (`sv`) checked by the JWT guard; demo account guarded.
- Backend, limits: per-account fixed-window `AiRateLimitGuard` on the six model-calling routes (`AI_RATE_LIMIT`, default 30/min, `429 AI_RATE_LIMITED` with `Retry-After` and `X-RateLimit-Remaining-AI`); configurable `TRUST_PROXY`.
- Backend, performance: composite indexes on Project `(userId, status)`, Prospect `(userId, expectedCloseDate)`, KnowledgeDoc `(userId, updatedAt)` and TimeEntry `(userId, billable, invoiceId)`; `wipeUserData` shared by demo reset and account deletion.
- Backend, features: monthly income goal (`User.monthlyIncomeGoal`, pure `incomeGoal()` with paid, invoiced-and-due and weighted pipeline closing this month, pace and per-day need, `DashboardData.goal`); getting-started checklist (`GET/PATCH /onboarding`, pure `buildOnboarding()`); timesheet report (`GET /reports/timesheet` and `.csv`, pure `buildTimesheet()` with totals, by project/task/day, client filter via projects or tasks, 366-day cap).
- AI service: `RequestGuardMiddleware` (413 by `Content-Length` or while reading bodies without one, `MAX_REQUEST_BYTES`) and security headers on every response; `POST /v1/rag/purge`; new `get_timesheet` tool with selector triggers and dependencies; `get_dashboard` reports the income goal; 3 new eval scenarios (62: recall 100%, ~18 of 53 tools offered, 1.6% fallback).
- Frontend, Settings: Account & security card (password change with a strength meter, sign out other devices, export, delete behind typing DELETE plus the password), Monthly income goal card (`/settings#goal` focuses it), Getting started toggle.
- Frontend, Dashboard: Getting started checklist (progress ring, next step highlighted, steps open the matching create dialog, can be hidden) and Monthly income goal card (stacked paid/invoiced/likely bar with pace and target markers, or a set-a-goal empty state).
- Frontend, `/timesheet`: period presets and custom range, client/project and billable filters kept in the URL, KPI cards, entries grouped by day, by project and by day, Print layout with the freelancer's details and CSV download; linked from the Time page and the command palette.
- Frontend, performance and build: `useProgressiveList` + `ShowMore` on the prospects table, invoices and knowledge base; rolldown vendor chunk groups (entry 965 kB → 119 kB, no chunk over the new 600 kB limit); build-time CSP meta tag via `vite-plugins/csp.ts` (script hashes, API origin from `VITE_API_URL`, `VITE_CSP=off` to skip).
- Frontend, accessibility and UX: route smoke test now audits every route for unnamed buttons, links, fields, images and dialogs and for a single `<h1>`; fixed the collapsed sidebar links and markdown `#` headings (rendered as `<h2>`); `RouteAnnouncer` live region; teaching empty states with actions on prospects, follow-ups and time.
- Docker (optional): `docker-compose.yml` with Dockerfiles for the three services, non-root users, health checks, named volumes and an nginx config (SPA fallback, immutable asset caching, security headers, unbuffered `/api` proxy for the copilot's event stream); root `.env.example` lists the two required secrets. Validated with `docker compose config` (no Docker daemon was available to build images).
- Docs: contract Round 5 section (routes, entities, 429/413 behaviour, headers, tool, settings), README sections on production readiness and Docker plus updated features, service READMEs list the new settings.

### Tests
- Backend unit: 124 passed (22 suites; was 112), incl. the rate window, income goal, onboarding rules and timesheet builder/CSV rows. Backend e2e: 151 passed (15 suites; was 138), incl. a new account suite (password change revoking old tokens, wrong/same password, sign out everywhere, demo guards, export, deletion with RAG purge, income goal on the dashboard and its validation, onboarding, timesheet filters/validation/ownership/CSV, the AI rate limit and the new indexes).
- AI service: 368 passed (was 356), incl. RAG purge isolation, 413 for oversized and chunked bodies, security headers, the timesheet tool, the dashboard goal summary and selector routing.
- Frontend: 171 passed (32 files; was 145), incl. password strength, goal parsing and bar segments, timesheet ranges, the progressive list, the CSP plugin, the route announcer, mock-API flows for password change, export, account deletion, the income goal, the getting-started checklist and the timesheet (URL filters and CSV), and the accessibility audit across all 19 smoke-tested routes.
- `npm run lint`, `npm run build` (backend, frontend; no chunk-size warning) and `npx oxlint` (0 errors, 45 warnings as before) clean; smoke run of backend + AI service with the demo user exercised the dashboard goal, onboarding, timesheet JSON and CSV, export, the demo password guard, the AI rate-limit header, the AI service's headers and 413, and with a new account the password change (old token 401), deletion with `ragPurged: true` and the token rejected afterwards.

## Round 6: Bug fixes 1/10 – auth, sessions and data isolation

### Found
- Frontend: a wrong current password on password change or account deletion (`401 WRONG_PASSWORD`) went through the global 401 handler and signed the user out instead of showing "not your current password".
- Backend: `POST /auth/sessions/revoke` was not guarded for the shared demo account, so any demo visitor could sign out every other visitor at once.
- Backend: anyone could register the reserved demo address (any case); the next `POST /auth/demo` then reset that person's data and handed their session to every demo visitor, and the demo guards locked the owner out of password change and deletion.
- AI service: agent tool ids were put into backend paths unchecked; `forget_memory` with id `.` became `DELETE /ai/memories` (wipes every memory, no confirmation) and `update_prospect` with `../auth/me` became `PATCH /auth/me`.
- Frontend: user-scoped client state (copilot conversation, persisted focus session with its task title, open task drawer or create dialog) survived a sign-out by 401 or account deletion, and a sign-in as another account in the same tab showed it to the next user.
- Frontend: deletes still in their 5-second undo window were sent after sign-out, either without a token (lost) or with the next account's token.
- Backend: `/ai/rag/search` (model query expansion and rerank) and `/ai/rag/reindex` (paid re-embedding of everything) bypassed the per-account AI rate limit.
- AI service: an account purge racing an in-flight RAG sync was undone; the sync wrote the deleted account's chunks back into the index after the purge.
- Frontend: a 401 for a request sent with a token that had just been replaced (password change, sign out other devices) signed the fresh session out, and other tabs of the same browser kept the revoked token in memory, got 401, signed out and wrote `token: null` to storage, signing out the tab that made the change on its next reload.

### Fixed
- `lib/api.ts`: a 401 calls the sign-out handler only when it answers the token currently in use and is not `WRONG_PASSWORD`.
- `AccountService.revokeSessions` returns `403` for the demo account; the Settings button is disabled there and the demo notice says so.
- `AuthService.register` returns `409` for the reserved demo address after email normalisation (the dev mock API does the same).
- Tool schemas: every id argument and `taskIds[]` item must match `^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`; `BackendClient.request` also refuses any path with a `.` or `..` segment.
- New `lib/session.ts`: `endSession()` and `clearUserScopedState()` reset the chat store, focus session, open dialogs and query cache, used by sign-out, the 401 handler and account deletion, and a store subscription clears the same whenever the signed-in account changes.
- `endSession()` flushes pending undoable deletes with `keepalive` before the token is dropped, so they go out with the token they were made with.
- `AiRateLimitGuard` added to `POST /ai/rag/search` and `POST /ai/rag/reindex`.
- `RagService.purge` takes the per-user sync lock before clearing the store and the new `SyncManager.forget` drops the user's sync bookkeeping.
- `installSessionSync()` (wired in the app shell) follows other tabs through `storage` events: a new token for the same account is picked up without losing state, a sign-out or account switch signs this tab out (after flushing its pending deletes) and clears the previous account's state.

### Tests
- Backend unit: 124 passed (22 suites; unchanged). Backend e2e: 155 passed (16 suites; was 151), new `security.e2e-spec.ts` (reserved demo address in any case, demo revoke `403` with both demo tokens still valid, revoke for a normal account, knowledge search and reindex counted by the AI rate limit per account).
- AI service: 387 passed (was 368), new `test_isolation_round6.py` (dot, path, query and encoded ids refused for `forget_memory` with no backend call, path ids on update, complete and get tools, real UUIDs still accepted, `BackendClient` dot-segment guard, purge during a running sync).
- Frontend: 178 passed (33 files; was 171): `WRONG_PASSWORD` and stale-token 401s don't sign out, pending deletes sent with the old token and `keepalive` on sign-out, user state cleared on sign-out and on an account switch, new token from another tab picked up, sign-out and account switch in another tab followed.
- `npm run lint`, `npm run build` (backend, frontend) and `npx oxlint` (0 errors, 45 warnings as before) clean; smoke run of backend + AI service with the demo user: dashboard 200, demo revoke `403` with the token still valid, registering ` Demo@FreelancePilot.app ` `409`, knowledge search showing `X-RateLimit-Remaining-AI: 29`, a malformed task id `404`.

## Round 7: Bug fixes 2/10 – dates, times and time zones

### Found
- Backend `startOfLocalDay` / `zonedTimeToUtc`: in zones whose clocks skip midnight (America/Santiago, America/Havana) the "start" of a spring-forward day was 23:00 on the previous day, and a wall-clock time inside a DST gap moved backwards (New York 02:30 → 01:30 EST; Santiago 00:30 → 23:30 the day before), so day/week/month windows started a day early and `POST /calendar/reschedule` saved a follow-up on the previous day and then answered `400`.
- Backend: timestamps sent without an offset (`dueAt`, `startedAt`/`endedAt`, `occurredAt`, `paidAt`) were read in the server's timezone and bare dates as UTC midnight, so "2026-12-18T14:30" from a Kolkata user landed at 01:00 the next day on a New York server, and a payment dated the 1st was booked in the previous month for negative-offset users.
- Backend: the same fields used `IsISO8601({ strict: true })`, which accepts week dates, ordinal dates, basic formats and hour-only times that `new Date()` cannot read; those requests crashed with `500`.
- Backend: `PATCH /invoices/:id { paidAt: null }` on a paid invoice stored `1970-01-01` as the payment date.
- Frontend: sign-up never sent a timezone, so every new account was in UTC and the server's "today", overdue, due-today, notifications, invoice status and week boundaries disagreed with the browser for most users (wrong for 5.5 hours a day in Kolkata, from 7 pm in New York).
- AI service: tool results (and the data for briefings, insights, email drafts and proposals) gave the model raw UTC timestamps with nothing saying so; it read a 09:00 Kolkata follow-up (03:30Z) as 3:30 and an 8 pm New York call (01:00Z) as "tomorrow".
- AI service: `log_activity` with an unreadable `occurredAt` ("last tuesday", "2026-02-30") crashed into "Internal error while running log_activity" instead of telling the model what to send.
- AI service: `update_invoice_status` with `paidAt` = today sent noon local time, which before noon is in the future and was refused by the backend ("paidAt cannot be in the future").
- Backend `GET /prospects/analytics`: the look-back window started at UTC midnight on the 1st, so deals created early on the 1st in UTC+ zones (or late on the last day in UTC− zones) fell into the wrong window.
- Backend `GET /dashboard`: "this week" time and earnings ran from Monday to today + 7 days, so time entered for next week counted towards this week.
- Backend CSV export: "Last contacted", "Completed at" and "Created" were UTC days (`slice(0, 10)`), a day off for evening/early-morning records outside UTC.
- Frontend: the manual time dialog refused sessions that run past midnight (22:30 → 01:15: "End time must be after start time").

### Fixed
- `zonedTimeToUtc` tries the offsets on both sides of the date, keeps the first exact match (ambiguous times → first occurrence) and moves a gap time forward by the gap; `startOfLocalDay` uses it, so every local day starts on that day.
- New `parseUserTimestamp(value, tz, defaultMinutes, dateOnlyNotAfter)`: offset-less times are the user's wall clock, bare dates are 09:00 (follow-ups), noon (activities, payments; capped at now for today) or midnight (time entries); used by the follow-up, time-entry, activity and invoice services.
- New `isTimestampString` / `IsTimestamp` validator (dates and times must exist, offsets ±14:00) replaces `IsISO8601` on those fields, so unreadable forms are `400`.
- `paidAt` is `IsOptionalNotNull`.
- `api.auth.register` sends the device's IANA zone (`browserTimeZone()`, skipped when the browser reports none or `Etc/Unknown`); the mock API stores it.
- `localize_timestamps()` rewrites UTC timestamp values as local time with offset in every tool result the agent sends to the model and in the feature prompts; the session prompt says timestamps are local.
- `log_activity` returns a clear error for an unreadable time; `update_invoice_status` uses now for "paid today" before noon.
- Analytics window starts at `startOfLocalDay(first of month, tz)`.
- Dashboard week window is `[Monday 00:00, next Monday 00:00)` local.
- CSV export uses `localDate(…, user timezone)`.
- New `manualRange()` treats an end time before the start time as the next day (shown as "Ends the next day"); equal times are refused.
- Contract: accepted timestamp inputs, the meaning of offset-less values and bare dates, `timezone` on register, and a Round 7 section.

### Tests
- Backend unit: 129 passed (22 suites; was 124): DST gaps at midnight and 02:30, ambiguous times, Kolkata midnight, offset-less and bare-date parsing with caps, accepted/refused timestamp forms, local analytics window.
- Backend e2e: 161 passed (17 suites; was 155), new `dates.e2e-spec.ts` (Kolkata follow-ups, time entries and activities, unreadable forms `400` instead of `500`, New York payment on the 1st counted this month and `paidAt: null` `400`, Santiago reschedule into a DST gap, next week's time not counted this week, local days in the CSV export). All six fail on the previous commit.
- AI service: 391 passed (was 387), new `test_dates_round7.py` (timestamp localisation, the agent's tool result for a Kolkata user, `log_activity` errors, paid today before noon). Evals unchanged (62 scenarios, recall 100%).
- Frontend: 182 passed (34 files; was 178): sign-up sends the device zone (and none for `Etc/Unknown`), overnight manual time ranges.
- `npm run lint`, `npm run build` (backend, frontend) and `npx oxlint` (0 errors, 45 warnings as before) clean; smoke run of backend + AI service with the demo user: dashboard, notifications, calendar, analytics, export and timesheet 200; a Kolkata follow-up at "2026-12-18T14:30" stored as 09:00Z; `2026-W51-3` `400`; a Santiago follow-up rescheduled into the DST gap answered `2026-09-06 01:30`; registering with `Asia/Kolkata` kept it; knowledge search through the AI service 200.

## Round 8: Bug fixes 3/10 – money, numbers and dates

### Found
- Backend `GET /invoices/summary` and the dashboard income goal added every invoice into one number in the profile currency, so after switching from USD to EUR the receivables card showed "4,550 EUR" for USD invoices (and mixed amounts once both existed); draft invoices kept the old currency, so a new invoice built from them went out in USD.
- Backend/frontend: project "Earned" and budget progress used all tracked minutes, so non-billable time counted as income and burned budget.
- Frontend time page: "Earnings" multiplied all billable time by the profile rate and ignored project rates (the timesheet and invoices used them).
- Backend `GET /dashboard`: win rate was `0%` when no deal had been won or lost yet, which reads as "every deal lost".
- Backend `PATCH /time-entries/:id`: a forgotten timer longer than 24 hours could not be renamed, re-assigned or marked non-billable (every edit re-ran the range check and answered `400`).
- Backend: time on a task that belongs to a project, logged without a `projectId`, was billed at the default rate on invoices, unbilled time and dashboard earnings, while the timesheet used the project rate; invoice lines named no project.
- Backend CSV import: "1.200.000" (dot thousands) was refused as unreadable and accounting negatives "(500)" were imported as +500; "-500" failed the row.
- AI service: the agent rounded money to whole units and used the profile currency ("1,235 EUR" for an invoice of 1,234.50 USD, "0 USD" for 0.40), and `list_invoices` added USD and EUR together.
- Backend next actions printed "1,234.5 USD" and notifications "$0" for small balances, both in the profile currency instead of the invoice's.
- AI service proposals: hours rounded to 0.1 skewed the implied rate (false "below your rate" warnings), and European amounts ("1.234,50 €") were read as 1.23450.
- Leftover dates: `GET /tasks?due=week` was a rolling 7 days (Wednesday → next Tuesday) instead of the rest of this week; the web app's "Due this week" followed it.
- Leftover dates: the follow-ups page listed items due earlier today under "Today" rather than "Overdue".
- Leftover dates: the calendar's "today", the recurrence picker's preview and the time page's week stayed on yesterday after midnight until the page was reloaded.
- Leftover dates: "Next week" on a follow-up due at 00:00 moved it to 09:00 (`getHours() || 9`).
- Leftover dates: CSV import of UTC timestamps ("2026-12-15T23:30:00Z") took the UTC day instead of the user's local day.
- Leftover dates: a monthly recurring task without a due date drifted (31st → 28th after February, then the 28th for ever) because the rule had no fixed day of month.

### Fixed
- `PATCH /auth/me` moves drafts to the new currency; the invoice summary counts only invoices in the summary currency and lists the rest per currency in a new `otherCurrencies` array (shown under the cards); income goal filtered by currency; frontend list footer and client card total per currency (`sumByCurrency`).
- New `Project.billableMinutes` (SQL sum of billable time plus running billable timers); project card/detail earnings and budget use it.
- New `billableEarnings()` on the time page uses each entry's project rate ("Earnings (at project rates)" when rates differ).
- `winRate` is `number | null`; the dashboard shows "–" with "no deals closed yet".
- Time-entry update checks the range only when `startedAt`/`endedAt` changes.
- Invoices (`describe`), unbilled time and dashboard earnings resolve the project through the entry's task when the entry has none.
- `parseMoney` handles dot thousands and accounting brackets; negative amounts are left empty with a warning; `parseDateCell` converts zoned timestamps to the user's local day (`safeTimezone(user.timezone)`).
- Agent `_money` keeps cents and takes the invoice's currency; `list_invoices` totals per currency; proposals parse European/US amounts and keep hours to 2 decimals.
- Next actions and notifications print cents when present and use the invoice currency.
- `due=week` = today through Sunday (backend and mock API).
- Follow-ups grouping: anything due before now is overdue, oldest first.
- New `useToday()` hook (rolls over at local midnight, re-checks on focus/visibility) used by the calendar, recurrence picker and time page.
- `nextWeekDate` keeps the original time, midnight included.
- New `pinRecurrence()` (backend and frontend): completing a monthly task whose rule has no `monthDay` pins it to the anchor's day.
- Contract: `Project.billableMinutes`, nullable `winRate`, `otherCurrencies`, and a Round 8 section.

### Tests
- Backend unit: 134 passed (22 suites; was 129): CSV money formats and zoned dates, next-action and notification amounts, `pinRecurrence`.
- Backend e2e: 169 passed (18 suites; was 161), new `money.e2e-spec.ts` (currency separation and drafts following a currency change, project `billableMinutes`, `winRate` null, editing a >24 h timer, task-project rate on unbilled/timesheet/invoice, `due=week` to Sunday, monthly pin, CSV import of a UTC timestamp, dot thousands and a bracket negative). All eight fail on the previous commit. `dashboard-search.e2e-spec.ts` now expects `winRate` null with no closed deals (intended change).
- AI service: 395 passed (was 391), new `test_money_round8.py` (cents and invoice currency in agent answers, per-currency `list_invoices`, European amounts and hour precision in proposals).
- Frontend: 191 passed (36 files; was 182): new `money.test.tsx` (billable project earnings, time-page project rates, win rate, per-currency totals, other-currency note), `use-today.test.tsx` (midnight rollover), recurrence pin, earlier-today follow-ups overdue, midnight "Next week".
- `npm run lint`, `npm run build` (backend, frontend) and `npx oxlint` (0 errors, 44 warnings; was 45) clean; smoke run of backend + AI service with the demo user: dashboard win rate 75, summary USD 4,550 outstanding with `otherCurrencies` empty; after switching to EUR the draft moved to EUR, headline outstanding 0 EUR and the USD invoices listed under `otherCurrencies`; projects report `billableMinutes`; `due=week` ended on Sunday 2026-12-20; CSV preview read "1.200.000" as 1,200,000 and left "(500)" empty with a warning; AI service health 200 (AI disabled without keys, as expected).

## Round 9: Bug fixes 4/10 – the agent loop, its stream and recovery

### Found
- AI service `Agent._run`: a model turn cut off by the output limit or the context window (`stop: max_tokens`) ended the run silently; a truncated answer looked finished, and when the cut fell inside a tool call (a long draft) the bubble stayed empty.
- AI service Groq and Gemini adapters: a stream that closed early without a finish reason was taken as a complete turn, so a half-written answer was presented as final and a half-streamed tool call whose arguments happened to parse was executed.
- AI service `Agent`: after a write tool or an approved action had succeeded, a later failure (provider dropped mid-answer, all providers down, internal error) still said "Please try again", and the web app's Retry/Regenerate replayed the request, creating the task or invoice a second time.
- AI service tool validation: schema patterns used Python's `$`, which also matches before a trailing newline, so ids, dates and times like `"t1\n"` passed validation and reached backend paths and bodies.
- AI service tool validation: Python's JSON parser accepts `NaN`/`Infinity` in model-streamed arguments (Groq), and `number` arguments let them through (`NaN < 0` is false), to be sent to the backend as invalid JSON.
- Backend `ChatService.stream`: the assistant message, the new pending confirmation and the generated title were saved only after the response had ended, so approving a confirmation as soon as it arrived could answer `409` and a reload right after the stream could miss the answer.
- Backend `ChatService.stream`: when the AI service died in the middle of an SSE frame, the backend's own `error` frame was glued onto the partial frame, making one unreadable event; the client silently dropped the error and showed a cut-off answer as complete.
- Backend `POST /ai/chat`: a message of only whitespace passed validation, was stored as an empty user turn and then failed inside the AI service with "There is no message to respond to".
- Frontend `hydrateMessages`: after a reload every answered confirmation showed "No longer pending", including approved actions that had run and cancelled ones.
- Frontend chat store: a stream that ended without `done`, `error` or `confirm` (connection closed under it) left the answer looking complete, with no error and no Retry.
- Frontend `ChatInput`: a message over the API's 8,000-character limit was sent anyway; the box was cleared, the request failed with a raw validation message and Retry could only fail again.

### Fixed
- `Agent._run` ends a cut-off turn with a text note ("I hit the length limit… ask me to continue"), the whole answer when nothing else was streamed.
- `GroqProvider`/`GeminiProvider.stream_turn` raise `ProviderError("the stream ended before the model finished")` when no finish reason arrived: fallback when nothing was streamed, an `error` otherwise; no tool call is run.
- New `Agent.writes_done` (successful write/confirm tool results) and `Agent._failure()`: errors after a write say the changes are saved and ask the user to continue; new `hasSavedChanges()` hides Retry/Regenerate (and makes `retry()` a no-op) for an answer that completed a write step, with a short hint instead.
- `validation._pattern()` compiles schema patterns with ECMA semantics (unescaped `$` → `\Z`); `_type_ok` refuses non-finite numbers.
- `ChatService.stream` persists before `res.end()`.
- `SseParser.midEvent` / `StreamCollector.midFrame`: the backend ends a partial frame with a blank line before writing its own `error` + `done`.
- `ChatDto.message` is trimmed before validation (`@Trim()`), with a clear 1–8000 character message; the dev mock API does the same.
- `storedDecision()` reads the decision the backend stored as the next user turn (`Approved: …` with a matching `tool_result`, or `Cancelled: …`) and shows approved, cancelled or expired.
- The chat store marks a stream with no terminal event as "The connection closed before the answer was complete".
- `ChatInput` shows a counter near the limit, keeps an over-long message in the box (`aria-invalid`, Send disabled) and never sends it; new `MAX_CHAT_MESSAGE_CHARS`.
- Contract: trimmed `message`, persistence before the stream ends, partial-frame handling, cut-off note, errors after writes, early-closed provider streams, pattern and number validation, and a Round 9 section.

### Tests
- Backend unit: 135 passed (22 suites; was 134): `StreamCollector.midFrame`.
- Backend e2e: 174 passed (19 suites; was 169), new `agent-stream.e2e-spec.ts` (error delivered after a mid-frame drop and after a clean close inside a frame, answer and confirmation stored before the stream ends with a slowed-down save, whitespace-only message `400` with nothing stored, trimmed message). Four of the five fail on the previous commit (the trim case already passed).
- AI service: 407 passed (was 395), new `test_agent_loop_round9.py` (cut-off notes with and without text, errors after a write and after an approved action, no change without writes, Groq/Gemini early close, fallback on an early close, trailing-newline ids/dates/times, `NaN`/`Infinity`, a newline id never reaching the backend, every registry pattern anchored at the true end). Evals unchanged (62 scenarios, recall 100%).
- Frontend: 201 passed (37 files; was 191), new `agent-loop.test.tsx` (approved/cancelled/failed/superseded confirmations after a reload, a stream without `done`, terminal `confirm`/`error`, no replay after a write, no Retry/Regenerate after writes but Retry for read-only answers, the 8,000-character limit).
- `npm run lint`, `npm run build` (backend, frontend) and `npx oxlint` (0 errors, 44 warnings as before) clean; smoke run of backend + AI service with the demo user: AI health 200 (AI disabled without keys), whitespace-only chat message `400` with no conversation stored, `hi` → `503 AI_DISABLED`; the agent loop driven by scripted providers against the live API refused a `"abc\n"` task id before any request, created a task, then on a mid-answer provider failure said the change was saved and to continue; a cut-off turn ended with the length-limit note (the smoke task was deleted afterwards).

## Round 10: Bug fixes 5/10 – the RAG pipeline and agent-loop leftovers

### Found
- AI service `text.tokenize`/`content_terms`: the token pattern was ASCII-only, so Cyrillic, Greek, CJK and Arabic text produced no lexical or dense terms; notes in those languages could not be found, and `fold()` stripped combining marks from every script.
- AI service `split_sentences`: abbreviations ("e.g", "No", "St" …) were matched inside words, so "items. Next", "first. Then" or "piano. The" were never split.
- AI service chunking: text without spaces (CJK, long URLs, base64) became one chunk of any size, far over the token budget.
- AI service chunking: an oversized Markdown table was flattened (rows split without the header) and an oversized fenced code block was cut line by line without fences, with its blank lines lost.
- AI service chunking: the heading pattern removed closing hashes greedily, so `## C#` became section "C".
- AI service `SyncManager` full reindex: the user's index was cleared before the corpus was fetched, so a failed fetch (backend down) left the user with an empty index.
- AI service `SyncManager`: a change notification that arrived while a sync was running was discarded at the end of that sync, so the change was not indexed until the next one; the debounced background sync also stopped after one pass.
- AI service retrieval: a query without content words (`???`, `what is it?`) or with a zero query vector bypassed the abstain gate (`not q` counted as covered) and returned six arbitrary chunks as sources.
- AI service purge: the user's cached query vectors survived the purge, and the IDF revision restarted at 1 after it, so cached vectors from the old vocabulary were reused against the new index.
- AI service citation guard: `[1; 2]` was passed through as text the web app does not link, and ranges such as `[2-9]` were not checked at all, so refs without a source reached the user.
- Backend corpus: a subtask's text includes its parent task, prospect and project names, but its `updatedAt` ignored them, so after a rename an incremental sync never re-sent the subtask.
- Backend `GET /knowledge/corpus?since=`: `IsISO8601` accepted week and ordinal dates (`2026-W51-3`, `2026-350`) that `new Date` cannot parse, giving `500`.
- Leftover (Round 9): Regenerate after a stopped or finished read-only answer stored the user message a second time.
- Leftover: approving or cancelling a confirmation counted against the AI rate limit and was refused at the limit, leaving the action pending.
- Leftover: two turns in one conversation (two tabs) ran at the same time, interleaving message order and leaving a stale confirmation pending.
- Leftover: when the AI service's 300-second limit (or an internal crash) stopped a run after writes, the error said "Please try again" without mentioning the saved changes.

### Fixed
- `text.py`: `_TOKEN` matches letters and digits of any script; `fold()` removes marks only after Latin letters; one-character non-ASCII terms (CJK) are kept; `approx_tokens` counts dense-script characters; full-width sentence ends (`。！？`) split; `_ABBREV_RE` matches abbreviations only as whole words. Local embedder id bumped to `local-hash-1024-v2` so existing indexes are re-embedded once.
- `chunking.py`: new `_split_words` (word boundaries, character split for oversize words) and `_pack_lines` (tables repeat the header row, code pieces reopen and close their fence); heading pattern keeps `C#`.
- `sync.py`: a full reindex keeps the index until the new corpus is in hand and rewrites in place; the dirty flag is cleared before a sync starts and restored on failure; new `is_dirty()`; the background sync loops while the user is dirty.
- `rerank.py`/`retriever.py`: no query terms means no coverage; a zero query vector skips the dense leg, so such queries abstain.
- `service.purge` drops the user's cached query vectors (`QueryEmbeddingCache.forget`).
- `citations.py`: ranges and semicolons are parsed and checked (`_refs`, at most 10 refs per range) and kept markers are written as `[1, 2]`.
- `main.sse_stream`: deadline and crash errors after a write end with the saved-changes note.
- `corpus.service.ts`: a task's `updatedAt` is the latest of its own, its parent's, its prospect's and its project's; `CorpusQueryDto.since` uses `@IsTimestamp()`.
- `ChatDto.retryOf` + `ChatService.retryTarget`: a regenerate replaces the last answer and reuses the user message when the text matches; the web app sends `retryOf` (`chat-store.retry`), and the mock API does the same.
- `AiRateLimitGuard`: confirmation answers (`action` without `message`) are not counted; new `RateWindow.remaining()` for the header.
- `ChatService`: one running turn per conversation; a second request waits up to 3 s, then `409 CONVERSATION_BUSY`.
- Contract: `retryOf`, `409 CONVERSATION_BUSY`, `since` validation, rate-limit exemption, v2 embedder id and a Round 10 section.

### Not fixed
- CJK search still has no partial-word lexical matching (FTS5 `unicode61` indexes a run of CJK characters as one token); the dense leg's character n-grams find such text, as the new test shows.
- No concrete failing case was found for a vector-dimension mismatch after an embedder change (the id check already triggers a re-embed), so nothing was changed there.

### Tests
- Backend unit: 135 passed (22 suites; unchanged).
- Backend e2e: 181 passed (20 suites; was 174), new `rag-agent.e2e-spec.ts` (subtask re-sent after a parent rename, bad `since` values `400`, regenerate reuses the user message, a mismatched `retryOf` stored as new, approving at the rate limit, `409 CONVERSATION_BUSY`, a turn sent right after another waits). All seven fail on the previous commit.
- AI service: 424 passed (was 407), new `test_rag_round10.py` (Russian/Greek terms and retrieval, sentence splitting, spaceless/CJK chunking, tables, code fences, `C#` heading, abstain without terms, failed and successful full reindex, change during sync, background sync loop, purge forgets query vectors, v2 embedder id, citation ranges and semicolons, deadline and crash after a write). All 17 fail on the previous commit. Four existing tests updated for the `local-hash-1024-v2` id. Evals unchanged (62 scenarios, recall 100%).
- Frontend: 204 passed (38 files; was 201), new `regenerate.test.ts` (Regenerate sends `retryOf`, does not repeat it, the mock API stores the user message once). Two of three fail on the previous commit.
- `npm run lint`, `npm run build` (backend, frontend) and `npx oxlint` (0 errors, 44 warnings as before) clean; smoke run of backend + AI service with the demo user: AI health 200 with embedder `local-hash-1024-v2`, `since=2026-W51-3` `400`, a Russian note found by a Russian query, `???` returned no results, full reindex twice (199 chunks, index kept), chat `503 AI_DISABLED` without keys.

## Round 11: Bug fixes 6/10 – web app state, caches and data flow

### Found
- Frontend `lib/tools.ts`: the agent's `merge_prospects` (a confirm tool) had no entry, so after the copilot merged two prospects nothing was refreshed and the merged-away prospect, its old follow-ups and links stayed on screen (the step was also labelled as a read).
- Frontend `SCOPES` (`lib/query-keys.ts`): writes did not refresh the views that copy their names or lose records through them. Deleting a prospect deletes its follow-ups and unlinks tasks, projects and docs, but the follow-ups page, task lists, projects and knowledge kept the old rows and names; renaming or deleting a project left `projectName` on tasks, time entries and the running timer; renaming or deleting a task left `taskTitle` on time entries and the timer, and moving a task to another project left unbilled time priced by the old one (with a 30 s `staleTime`, going to those pages right away showed the stale data).
- Frontend `SCOPES.memories` / `SCOPES.knowledge` invalidated the whole `ai` scope: an agent `remember`/`forget_memory` or any knowledge-base edit marked the daily briefing stale, so with the dashboard open it was regenerated (a rate-limited model call), along with the AI status and the conversation list.
- Frontend undoable deletes (`lib/undo.ts` users): when the undo window closed and the delete went through, the rows were un-hidden before the list refetch arrived, so a deleted task, follow-up or time entry flashed back for the length of the refetch (and stayed if the refetch failed).
- Frontend: a task waiting out its undo window was hidden only on the Tasks page; a task deleted from a drawer opened on the dashboard, a prospect page, a parent task's subtasks or the calendar stayed listed there for 5 s, and deleting it again from there failed with "Couldn’t delete the task".
- Frontend `useUpdateTask`: ticking a task on a prospect page was not optimistic (the prospect's task list was snapshotted but never patched), so the checkbox did nothing until the refetch came back.
- Frontend task board and pipeline: a drag on a board filtered by a search, filter or saved view renumbered the visible cards of both columns `0…n-1`, which moved cards the filter hides (a deal at position 57 jumped to 1 when another deal was dropped above it).
- Frontend list pages: a failed load showed the empty state – "No follow-ups yet"/"Inbox zero", "No projects yet", "No invoices yet", "Your knowledge base is empty", "No time this week" – with no error and no retry.
- Frontend detail pages (project, prospect, invoice, document): any failed load (`500`, network) said "not found … it may have been deleted".
- Frontend focus mode: a focus round that ended while the app was closed never stopped the task timer it had started (the controller only stopped a timer it remembered tracking in this page load), so time kept running through the break and beyond; when the round ended on screen the timer stopped at "now", not when the round ended.
- Frontend focus mode: the full-screen view was `aria-modal` without a focus trap or the `data-focus-trap` marker, so Tab left it and single-key shortcuts still ran behind it (`n` opened the new-task dialog underneath the overlay, where its focus trap then held the keyboard).
- Frontend command palette: "Start a focus session" replaced a running session, dropping its rounds and stopping the time it was tracking (the `f` shortcut opened it instead), and it ignored the open task.
- Frontend saved views: saving a view before the list had loaded (or after it failed) cached a one-item list that hid every other view for five minutes; deleting a view while the list was being fetched let the fetch bring it back.

### Fixed
- `merge_prospects` added to `TOOL_META` with the new `SCOPES.merge` (also used by the merge dialog), labels added for the read/LLM tools that had none; new AI-service test checks every write/confirm tool against the web app's table.
- `SCOPES.prospects`, `SCOPES.projects` and `SCOPES.tasks` cover the dependent caches (`follow-ups`, `tasks`/`task`, `projects`/`project`, `unbilled`, `knowledge`/`knowledge-doc`, `time-entries`, `timer`).
- Scopes can be key prefixes (`QueryScope`); knowledge edits refresh `['ai', 'rag']` and memories `['ai', 'memories']` only.
- On commit, deletes take the rows out of every cache that lists them (`dropTasksFromCache`; follow-up and time-entry lists, prospect pages, the calendar) before un-hiding them.
- `useDashboard`, `useProspect`, `useTask` (subtasks and counts) and `useCalendar` filter undo-pending tasks (and follow-ups on the calendar) with `select`.
- `useUpdateTask` patches the task lists inside cached prospect details.
- New `movedPositions()` in `components/kanban.tsx`: only the moved card is sent, at a position between its new visible neighbours; the visible column is renumbered from its lowest position only when neighbours tie. Used by the task board and the pipeline.
- New `LoadError` (with retry) on the follow-ups, projects, invoices, knowledge and time pages when a load fails with no data; new `isNotFound()`: detail pages say "not found" only for `404`, otherwise "Couldn’t load …" with retry.
- `FocusController` waits for the running timer, stops it when a round is over and, when the round ended more than a minute ago, moves its end back to when the round ended (`useStopTimer` takes an optional `endedAt`: stop, then `PATCH endedAt`); new `phaseEndsAt()`.
- The focus view uses `useFocusTrap` with `data-focus-trap` (Escape minimises, focus returns, shortcuts paused, Space toggles pause off controls); `mod+k`/`mod+j` minimise it before opening the palette or copilot.
- New `openOrStartFocus()` used by the palette ("Open the focus session" while one runs) and the `f` shortcut.
- `useCreateView` appends only to a cached list and refetches otherwise; `useDeleteView` cancels an in-flight fetch and refetches when settled.
- Contract: a Round 11 section (single-card reorder payloads, tool refresh table, briefing not regenerated, focus-timer stop then `PATCH endedAt`); no shape changed.

### Tests
- Backend unit: 135 passed (22 suites; unchanged). Backend e2e: 181 passed (20 suites; unchanged). No backend code changed.
- AI service: 426 passed (was 424), new `test_web_tool_meta_round11.py` (every write/confirm tool refreshes something in the web app; every tool has a label). Both fail on the previous commit.
- Frontend: 222 passed (40 files; was 204), new `state-round11.test.tsx` (merge and dependency scopes, briefing not invalidated by memories or knowledge, no flash-back after a delete commits, undo-pending tasks hidden on the dashboard, prospect page, subtasks and calendar, optimistic tick on a prospect page, saving a view with no list cached, load errors on the follow-ups and projects pages, "couldn’t load" vs "not found" on a project page, a focus round that ended while closed stops its timer at the round's end, the focus view as a modal, the palette opening a running session) and `board-reorder.test.tsx` (`movedPositions`, task board and pipeline send only the moved card). 17 of the 18 new tests fail on the previous commit (the `404` "not found" case is a guard).
- `npm run lint`, `npm run build` (backend, frontend) and `npx oxlint` (0 errors, 44 warnings as before) clean; smoke run of backend + AI service with the demo user: single-card reorders with fractional positions (`2.5` between 2 and 3, `-1` into done with `completedAt` set, a lead at `-0.5` above the first) kept every other position; timer started, stopped, then `PATCH endedAt` back to one second after the start accepted; missing project `404`; view created and deleted; dashboard 200; AI health 200 (AI disabled without keys).

## Round 12: Bug fixes 7/10 – forms, validation and keyboard handling

### Found
- Frontend task drawer (open from Round 11): title, description and estimate were saved only on blur, so text typed and then closed with Escape, the close button or a link (or a switch to another task) was lost; an emptied title also stayed blank on screen while the task kept its old title.
- Frontend board (open from Round 11): a dropped card jumped back to its old column for a frame, because the board cleared its drag state at once while the parent's optimistic cache update arrives a tick later (`onMutate` awaits, and query observers are notified on a timer).
- Frontend prospect edit dialog: it always resent the old `probability`, so moving a deal to another stage there kept the old value (a lead moved to Won stayed at 10% in the forecast); emptying the field ("use the stage default") did nothing, and a fractional value was sent and refused by the API. The dev mock API also used different stage defaults from the backend.
- Frontend settings: the profile card reset itself whenever the user record changed and the billing card did the same, so saving the income goal or the other card wiped what was being typed in the profile or billing form.
- Frontend manual time dialog: it stays mounted, so it reopened with the last entry's description and times (one click logged the same time again), an old error and the date it was first opened.
- Frontend document editor: saving from the Preview tab with no content did nothing visible; the "Add some content" error lives under the editor, which the Preview tab hides.
- Frontend template dialog: a template that failed to render showed a loading skeleton for ever, a failed template list said "No templates yet", and a remembered template that had since been deleted stayed selected.
- Frontend quick-add and activity composer: the text stays in the box until the server answers and Enter (quick-add) or Ctrl/⌘+Enter (activity) was not blocked meanwhile, so a second press created the same task or logged the same activity twice.
- Frontend keyboard and input methods: Enter that confirms a Japanese/Chinese/Korean composition added the half-typed task (quick-add), committed a half-typed tag (every tag field) or blurred the task title, and Escape that cancels a composition closed the whole dialog or drawer, losing the form.
- Frontend `useFocusTrap`: Escape called the `onClose` of the render that opened the dialog, not the current one (a stale closure for any dialog whose close handler changes while it is open).
- Frontend `Field required`: the asterisk is `aria-hidden` and the control had no `aria-required`, so screen readers never announced required fields.
- Frontend project dialog: "Due date must be after the start date" was shown under (and marked invalid) the Name field; a negative budget or hourly rate was sent and refused by the API with a raw message.
- Frontend task estimates (new-task dialog and drawer): fractional, negative or too-large estimates were sent and refused by the API with a raw toast ("estimateMinutes must be an integer number"), and the drawer kept showing the refused value as if saved.
- Frontend invoice composer: a negative discount passed validation (the preview total went up) and a malformed client email was sent; both came back as raw API messages; line-item errors were not tied to their inputs or announced.
- Frontend "Record payment" dialog: it was not a form, so Enter in the date field did nothing.

### Fixed
- Task drawer: `commitTitle` / `commitDescription` / `commitEstimate` (no duplicate sends via a sent-values ref) run on blur and are flushed on unmount; an emptied title is restored; the estimate is a controlled field with its own error.
- `Kanban` keeps the dropped order (`dropped`) until `items` changes (the optimistic update or a rollback) or 2 s pass.
- Prospect dialog sends `probability` only when changed, the stage default (`STAGE_PROBABILITY`, new in `lib/constants.ts`) when emptied, and checks it is a whole 0–100; the mock API uses the same table.
- New `rebaseForm()` (`lib/form-sync.ts`): the profile and billing cards take new server values only for fields the user has not edited, and reset to the saved record after their own save.
- The manual time dialog starts fresh (today via `useToday()`, 09:00–10:00, no text, no error) each time it opens.
- The document editor switches to the Write tab when the content is invalid.
- Template dialog: `LoadError` for a failed list or render; a pick that is no longer listed falls back to the first template.
- Quick-add and the activity composer ignore a submit while their request is in flight (`inFlight` ref).
- New `isComposingKey()` (`isComposing` or Safari's keyCode 229) guards Enter in quick-add, tag inputs, the task title, the activity composer and the copilot input, and Escape in every focus trap.
- `useFocusTrap` reads the latest `onEscape` through a ref.
- `Field` passes `required` through its context; `Input`, `Textarea` and `Select` set `aria-required`.
- Project dialog: per-field errors (`dueDate`, `budget`, `hourlyRate`), `min` on the due date.
- New `parseEstimate()` (`features/tasks/estimate.ts`) used by the new-task dialog and the drawer; `maxLength` on the text fields matches the API limits.
- Invoice composer: discount must be 0 or more, client email checked; line errors carry `aria-invalid`/`aria-describedby` and `role="alert"`.
- "Record payment" is a form with a submit button (Enter records the payment, guarded against invalid dates and a pending save).
- Contract: a Round 12 section (probability only when changed, client-side limits, drawer flush on close); no shape changed.

### Tests
- Backend unit: 135 passed (22 suites; unchanged). Backend e2e: 181 passed (20 suites; unchanged). No backend code changed.
- AI service: 426 passed (unchanged).
- Frontend: 250 passed (42 files; was 222), new `forms-round12.test.tsx` (26: drawer saves on Escape and the close button without blur and only once, refused and emptied values, estimates in the dialog, prospect stage change/emptied/fractional probability, settings cards keep edits, manual time dialog reset, document preview error, template errors, double Enter / Ctrl+Enter, IME Enter and Escape, current Escape handler, `aria-required`, project date error placement, invoice discount and email, Enter records a payment) and `kanban-drop.test.tsx` (2: the dropped card stays in its new column until the items change, rollback and timeout). 24 of the 28 new tests fail on the previous commit (the others are a no-double-save guard, the timeout fallback and two pure helpers).
- `npm run lint`, `npm run build` (backend, frontend) and `npx oxlint` (0 errors, 43 warnings; was 44) clean; smoke run of backend + AI service with the demo user: a lead moved to Won without `probability` got 100 (resending the old value, as the dialog used to, keeps it), `estimateMinutes: 7.5`, `probability: 33.5` and `discount: -50` answer `400` as the web app now checks first, a task PATCH with estimate 90 and a description saved, dashboard 200, AI health 200.

## Round 13: Bug fixes 8/10 – backend robustness: imports, limits, cascades and error shapes

### Found
- Backend import body limit: the import routes shared the global 1 MB JSON limit, so a CSV within the documented 950,000 characters failed with `413 "request entity too large"` once it held accented text (a 937,509-character file was 1.85 MB as JSON).
- Backend CSV parser: a quoted value that was never closed swallowed every following line into one cell, so a 3-row file imported as 1 row with a garbled name and no error.
- Backend import "update" mode: two rows matching the same existing record (one by email, one by name + company) both updated it (`updated: 2`); the second row overwrote the first, changing the email.
- Backend tags: bulk `addTags`, prospect merge and import update combined tag lists without the 20-tag limit, leaving records with 22+ tags that `PATCH` then refused (`tags must contain no more than 20 elements`), so the record could not be saved from the web app.
- Backend error filter: Nest 12's Express adapter wraps body-parser errors in an `HttpException`, so the documented `Malformed JSON body` mapping never ran; malformed and `null` bodies returned the parser's text ("Expected property name or '}' in JSON at position 1…"), large bodies "request entity too large", and the rate limiter "ThrottlerException: Too Many Requests".
- Backend search: SQLite's `LOWER()`/`LIKE` fold ASCII only, so `q=émilie` or `q=Ölberg` found nothing on lists, `/api/search` and memories, and `tag=Ürgent` missed `ürgent`.
- Backend time entries: time logged on a task before it had a project stayed without a project after the task joined one (project card and `/invoices/unbilled` showed 0 while the timesheet billed 120 min at the project rate), and deleting the task left those entries with no project at the default rate.
- Backend saved views: views filtered on a prospect or project kept pointing at it after a merge or delete, so they silently showed an empty list.
- Backend import number cells: task estimates read only digits ("2h" became 2 minutes, "1h 30m" 130) and money ignored `k`/`M` ("5k" became 5).
- Frontend import dialog (Windows): `file.text()` decodes UTF-8 only, so CSVs saved by Excel on Windows (Windows-1252) or as "Unicode Text" (UTF-16) imported with `�` in every accented name.
- Backend knowledge upload (Windows): Windows-1252 and UTF-16 text files were rejected as "not UTF-8 text".

### Fixed
- `app.setup.ts`: `/api/import` gets its own JSON parser with a 4 MB limit (`IMPORT_BODY_LIMIT`), registered before the global 1 MB one.
- `parseCsv` tracks line numbers and throws `CsvSyntaxError` for an unclosed quote; the import service turns it into `400 "Line N opens a quoted value…"`.
- Import `analyse` remembers which existing record each row matched (`claimed`); a later row matching the same record is a duplicate of that earlier row.
- `normalizeTags` keeps at most `MAX_TAGS` (20, earlier tags first); `IsTags` uses the same constant, so every combined list is valid input.
- `AllExceptionsFilter` maps body-parser errors found on `exception.cause` (`Malformed JSON body`, `Request body is too large`); the throttler gets an `errorMessage` (`tooManyRequestsMessage`: "Too many requests. Try again in N seconds.").
- New `database/sql-functions.ts` registers a deterministic `fp_lower()` (JavaScript `toLowerCase`) on the SQLite connection; `whereContains`, the task tag filter and memory search use it.
- `TasksService`: giving a task a project also sets it on the task's entries that have none; deleting tasks copies each task's project onto its project-less entries before unlinking them.
- New `views/view-links.ts` (`relinkViewFilters`): prospect merge relinks `prospectId` filters to the target; deleting a prospect or project drops that filter key.
- `import-spec`: new `parseMinutes` (bare minutes, `H:MM`, `1h30`, `2h`, `1h 30m`, `90 min`, `1.5 hours`; anything else stays a warning) for `estimateMinutes`; `parseMoney` reads `k`/`M` suffixes.
- Frontend: new `features/import-export/decode.ts` (`decodeTextBytes`/`readTextFile`: UTF-16 by byte-order mark, strict UTF-8, else Windows-1252), used by the import dialog.
- `decodeTextUpload`: UTF-16 by byte-order mark, strict UTF-8, else Windows-1252 unless the bytes look binary (NUL bytes or more than 1% control bytes).
- Contract: upload and import lines updated, plus a Round 13 section (body limits, error messages, unclosed quotes, one update per record, units, tag cap, Unicode search, saved views, time-entry projects, encodings).

### Tests
- Backend unit: 145 passed (22 suites; was 135): unclosed quote with line numbers on CRLF/LF/CR, `parseMinutes` and `k`/`M` money, the tag cap, Windows-1252/UTF-16 upload decoding, wrapped body-parser errors and the rate-limit wording.
- Backend e2e: 194 passed (21 suites; was 181), new `robustness.e2e-spec.ts` (13: a 930k-character accented import, unclosed quote, one update per record, units, tag cap via bulk/merge/import, malformed/null/oversized bodies, Unicode search across lists, search, tags and memories, saved views after merge and delete, time-entry projects after linking and deleting tasks, Windows encodings on upload, 429 message). All 13 fail on the previous commit, as do the 10 new unit tests.
- AI service: 426 passed (unchanged; no AI-service change).
- Frontend: 254 passed (43 files; was 250), new `import-round13.test.tsx` (4: Windows-1252, UTF-16 and UTF-8 decoding, and the import wizard showing "Jürgen Müller" from a Windows-1252 file, which fails on the previous commit).
- `npm run lint`, `npm run build` (backend, frontend) and `npx oxlint` (0 errors, 43 warnings; unchanged) clean; smoke run of backend + AI service on a fresh database with the demo user: malformed JSON → `400 "Malformed JSON body"`, unclosed quote → `400` naming line 2, a 930k-character accented CSV previewed, `q=émilie` found "Émilie Dubois", estimates `1h 30m`/`2h` → 90/120, a Windows-1252 upload read as "Café € 5", tasks/projects/invoices/views 200, AI status 200.
- Not fixed: an export → re-import round trip sets "Completed at" to the import time and does not import "Repeats" (left for a later round).

## Round 14: Bug fixes 9/10 – cross-service contracts and no-AI-key mode

### Found
- Backend CSV import (open issue from Round 13): the task export writes "Repeats" and "Completed at", but the import had no field for either, so an export → re-import round trip turned every repeating task into a one-off and stamped every done task as completed at the import time.
- Frontend import dialog: the mapping hint printed a parsed object as `e.g. [object Object]` (it now has to show a repeat rule).
- AI service `list_tasks`: the tool description promises done tasks are left out unless `includeDone` is true, but the tool never sent `includeDone`, and the backend includes done tasks by default, so "what's open?" listed finished work (38 tasks, 8 of them done, on the demo account).
- AI service `get_receivables`: `GET /api/invoices/summary` keeps invoices in other currencies out of the headline and lists them in `otherCurrencies`, which the tool ignored; a USD user whose clients owed 1,200 EUR was told "Nobody owes you money right now".
- AI service compact invoices: the model view of an invoice had no `currency`, so amounts on invoices issued in another currency read as the user's currency.
- Backend next actions (and the mock): `overdue_task` items linked to `/tasks` instead of `/tasks?task=<id>` (the drawer), unlike notifications and calendar items and the Round 3 contract.
- Frontend copilot context: any path segment after `/prospects/` or `/projects/`, or any `?task=` value, was sent as `context.entityId`; the backend requires a UUID, so on a stale or mistyped link every chat turn failed with `400 context.entityId must be a UUID`.
- Frontend mock server, AI off: every `/ai/*` route except `/ai/status` answered `503`, while the real backend keeps conversations, feedback, usage, memories and the RAG routes working without a model.
- Frontend mock server, task import: the mapped status and priority were dropped (every imported task became `todo`/`medium`), unlike the real import.

### Fixed
- `import-spec.ts`: new task fields `recurrence` ("Repeats", new kind `recurrence`, parsed by the new `parseRecurrence`, which reads every `describeRecurrence` output plus common spellings such as "Every week on Tues and Thursday") and `completedAt` ("Completed at", kind `date`). A cell that is not a rule, a rule ending before the due date, and a completion day on a task that is not done are dropped with a warning.
- `import-export.service.ts` / `tasks.service.ts`: `createIn` takes an optional `completedAt`; the import stores the file's completion day at noon in the user's time zone (a future day falls back to the import time with a warning), in create and update modes.
- `import-export/hooks.ts`: new `sampleText` (lists joined, repeat rules in words) used by the dialog's mapping hints.
- `definitions.py`: `list_tasks` sends `includeDone=false` unless the model passes `includeDone` or asks for `status: 'done'`; `get_receivables` adds other-currency amounts to its summary (or reports them alone) and to its data; `compact.py` adds `currency` to invoices and `otherCurrencies` to the receivables view.
- `next-actions.ts` and the mock: `overdue_task` → `/tasks?task=<id>`.
- `use-copilot-context.ts`: entity context only for UUID ids; `page` cut to 300 characters (the DTO limit).
- `mocks/server.ts`: `503 AI_DISABLED` only on the six model routes; task import keeps status and priority (and sets `completedAt` for done tasks).
- Contract: `/api/auth/demo` listed as public, the `NextAction.href` note, and a Round 14 section.

### Tests
- Backend unit: 147 passed (22 suites; was 145): every exported repeat rule reads back to the same rule, and the export headers map to `recurrence`/`completedAt` with the completion day kept only for done tasks; `overdue_task` href asserted in `next-actions.spec.ts`.
- Backend e2e: 197 passed (22 suites; was 194), new `contract.e2e-spec.ts` (3: export → import keeps Completed at and Repeats, repeat-rule warnings, update mode sets the completion day). All 3 and the new unit assertions fail on the previous commit.
- AI service: 430 passed (was 426), new `test_contract_round14.py` (4: `includeDone` default, other-currency receivables alone and after the headline, nothing owed); 3 fail on the previous commit (the fourth guards the unchanged "nothing owed" text).
- Frontend: 260 passed (44 files; was 254), new `contract-round14.test.ts` (6: copilot context ids and page length, repeat-rule samples, mock 503s with AI off, overdue-task href, imported status/priority); the 4 that cover changed behaviour fail on the previous commit.
- `npm run lint`, `npm run build` (backend, frontend) and `npx oxlint` (0 errors, 43 warnings; unchanged) clean; smoke run of backend + AI service (no keys) on a fresh database with the demo user: the task export re-imported with Repeats and Completed at mapped and no warnings, overdue-task actions link to `/tasks?task=<id>`, memories 200 and briefing 503 with AI off.
- Not changed: the Knowledge "Retrieval playground" and the Settings memory/usage cards stay hidden when AI is off, as the contract says ("the frontend then hides all AI UI"), although the RAG routes would work without a key.

## Round 15: Bug fixes 10/10 – final sweep: setup and deploy files, AI-off mode and RAG freshness

### Found
- Backend RAG corpus: after the demo account was reset (the second "Try the demo"), the search index was left empty. The re-seeded rows carry dates in the past, so the incremental sync (`?since=` the last watermark) received only the tombstones of the old rows and deleted all 187 items (smoke run: `received=0 deleted=187`). Knowledge search and the copilot's grounding found nothing.
- Backend RAG corpus: changing the profile currency never reached the index. Deal values, budgets and rates are written into the corpus text with the currency, but no row's `updatedAt` moves, so the index kept "18,000 USD" after the switch to EUR.
- Backend/web app: Settings → AI copilot → "Check again" refetched `GET /api/ai/status`, which the backend answers from a 30-second cache, so a key added a moment ago still read as "Disabled".
- Leftover (Round 14): the backend's cached AI on/off state stayed "enabled" for up to 30 s after the AI service answered `503 AI_DISABLED`; the web app's own re-check 30 s later could then show the copilot again.
- Leftover (Round 14): with AI off, the Knowledge "Retrieval playground" and the Settings "Copilot memory" and "Copilot usage" cards were hidden, although their routes work without a key. The playground's help text also said a "cross-encoder" reranks results; the service uses an LLM listwise reranker or, without a key, a heuristic one.
- Leftover (Round 14): the mock server's CSV export had 7 of the real 16 prospect columns and 4 of the 13 task columns, and wrote lists ("a; b") and padded values without the quotes the real export uses.
- Frontend CSP build plugin (`vite-plugins/csp.ts`): inline scripts were hashed as they are in `index.html`. On a Windows checkout (Git's default `autocrlf`) the file has CR LF line ends, but browsers hash the script text after turning CR LF into LF, so the built app's CSP blocked its own theme script (a theme flash and a CSP error on every load).
- Docker (`frontend/docker/nginx.conf`): `client_max_body_size 3m` was below the API's 4 MB CSV-import limit, so a large import got nginx's HTML `413` page instead of the API's answer.
- `scripts/dev.ps1`: the repo path was quoted into each window's command (`"cd '$root\…'"`), which broke for a folder name with an apostrophe (`C:\Users\O'Brien\…`); the windows also relied on the machine's execution policy for `Activate.ps1`/`npm.ps1`, and nothing said that setup had not been run.
- `scripts/setup.ps1`: `$ErrorActionPreference = 'Stop'` does not cover programs such as npm and pip, so a failed install carried on and printed "Done"; there was no check for Node.js 22+ or Python 3.11+.
- AI service tests: `make_settings()` still read the process environment, so a developer with `ANTHROPIC_API_KEY` (or `APP_ENV`, `EMBEDDINGS_PROVIDER`…) exported got failing tests (`test_health_without_keys_reports_ai_disabled`), and tests expecting no provider could have called the real API with that key.
- Docs: the README's manual Windows steps ran `Activate.ps1` (blocked by the default execution policy), presented `AI_SERVICE_KEY`/`JWT_SECRET` as required in development and did not say which Python the macOS/Linux steps need; the README's "no AI key" sentence, `ai-service/.env.example` and `ai-service/README.md` said every AI route or surface goes away without a key; the AI architecture paragraph did not say which stages fall back to heuristics without a key.

### Fixed
- New `users.corpusResetAt`: set by the demo re-seed and by a currency change; `CorpusService.build` returns every item to a sync whose `since` is older than it (tombstones are still listed, the AI service skips unchanged hashes).
- `GET /api/ai/status?refresh=true` calls `AiClient.status(true)`; new `useRecheckAiStatus()` behind "Check again".
- New `AiClient.mapError()` (used by `request()` and the chat stream) drops the cached status on any `503 AI_DISABLED`.
- Knowledge page always shows the Documents / Retrieval playground tabs; Settings always shows the memory and usage cards; the playground's "How retrieval works" names the real rerankers and the keyless fallbacks.
- Mock `GET /export/:entity` writes the real column lists (`MOCK_EXPORT_HEADERS`) from the prospect/task views, and its `csvCell` follows the backend's quoting.
- `inlineScriptHashes` normalises CR LF and lone CR to LF before hashing.
- nginx `client_max_body_size 5m` (above the 4 MB import limit and the 2 MB upload), with a comment tying it to `IMPORT_BODY_LIMIT`.
- `dev.ps1` starts each window with `-WorkingDirectory` and its own `-ExecutionPolicy Bypass`, runs uvicorn through the venv's `python.exe`, and stops early when setup has not run; `dev.sh` does the same setup check.
- `setup.ps1` checks `$LASTEXITCODE` after every install (`Assert-Success`), checks Node.js 22+ and Python 3.11+, uses `py -3` (or `python`) and literal paths.
- `tests/conftest.py` removes every settings variable from the environment at collection and passes every field to `Settings` explicitly.
- README: Windows manual steps without `Activate.ps1`, optional `.env` edits explained, Python 3.11+ for macOS/Linux, the no-key behaviour, and the AI paragraph checked against the code (router + pre-retrieval, self-querying filters, multi-query/HyDE or synonyms, FTS5 BM25 + dense (Gemini/Voyage/local) with RRF, LLM or heuristic rerank, abstain threshold, MMR, small-to-big, streaming citation check, `update_plan`, 53 tools); `ai-service/.env.example` and `ai-service/README.md` corrected; contract: `refresh`, the "hide only model-calling features" rule and a Round 15 section.

### Tests
- Backend unit: 150 passed (23 suites; was 147), new `config/deploy-files.spec.ts` (nginx body limit above the API's limits, `setup.ps1` checks each install, `dev.ps1` quotes no path and needs no system-wide script policy). All 3 fail on the previous commit.
- Backend e2e: 202 passed (23 suites; was 197), new `final-sweep.e2e-spec.ts` (corpus after a demo reset, corpus after a currency change, cached status dropped on `AI_DISABLED` from a model route and from the chat stream, `?refresh=true`). The reset, currency and both cache-drop tests fail on the previous commit (the old controller ignored `refresh`, so that test checks the new query handling).
- AI service: 432 passed (was 430), new `test_final_round15.py` (no settings variable left in the environment, `make_settings` ignores exported keys); the second fails on the previous commit, and the whole suite now passes with provider keys, `APP_ENV=production` and `RAG_TOP_K` exported (it failed before).
- Frontend: 265 passed (45 files; was 260), new `final-round15.test.tsx` (playground and memory/usage cards with AI off, "Check again" sends `refresh=true`, mock export columns compared with the real export service's source) and a CR LF case in `vite-plugins/csp.test.ts`. The CR LF, playground, Settings cards and export-columns tests fail on the previous commit; the "Check again" test needs the new `refresh` request.
- `npm run lint`, `npm run build` (backend, frontend) and `npx oxlint` (0 errors, 43 warnings; unchanged) clean; `docker compose config` valid; `bash -n scripts/dev.sh` clean (PowerShell is not available here, so the `.ps1` changes are covered by the static checks only). Smoke run of backend + AI service (no keys): "Try the demo" twice → the second sync received 187 items and removed the 187 old ones, and "rate card" still found the rate card; a switch to EUR re-sent the 25 items with amounts ("18,000 EUR"); `GET /api/ai/status?refresh=true` 200; RAG search, stats, memories and usage 200 with AI off.
