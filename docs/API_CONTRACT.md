# FreelancePilot — API contract (v1)

Three services:

| Service | Tech | Port | Notes |
|---|---|---|---|
| `frontend/` | React 19 + Vite + TypeScript + Tailwind 4 | 5173 | Vite dev server proxies `/api` to the backend. Talks ONLY to the backend. |
| `backend/` | NestJS + TypeORM + SQLite (better-sqlite3) | 3000 | REST under `/api`. Owns all data, auth and conversation history. Proxies AI calls to the AI service. |
| `ai-service/` | FastAPI (Python 3.11+) | 8000 | Agent loop + tools. Tools call the backend REST API **with the end user's JWT**, so the agent can only touch that user's data. |

All JSON is camelCase. Timestamps are ISO-8601 strings (UTC, e.g. `2026-12-16T09:30:00.000Z`). Timestamps sent *to* the backend (`dueAt`, `startedAt`, `endedAt`, `occurredAt`, `paidAt`) may be `YYYY-MM-DDTHH:mm[:ss[.fff]]` with `Z` or an offset, or without one, which means wall-clock time in the user's timezone (Round 7); a bare `YYYY-MM-DD` is accepted where noted. Week, ordinal and basic ISO forms are refused with `400`. Calendar-only dates (`dueDate`, `startDate`) are `YYYY-MM-DD` strings or `null`. IDs are UUID strings. Money is a plain number in the user's currency.

Errors from the backend: `{ "statusCode": 400, "message": "text or string[]", "error": "Bad Request" }`.

Every `/api` response carries `Cache-Control: no-store` (per-user data must not be cached by browsers or proxies); the chat SSE stream uses `no-cache, no-transform`.

Auth: `Authorization: Bearer <accessToken>` on every `/api` route except `/api/auth/register`, `/api/auth/login`, `/api/auth/demo`, `/api/health`.

---

## Enums

- `TaskStatus`: `todo | in_progress | review | done`
- `TaskPriority`: `low | medium | high | urgent`
- `ProspectStage`: `lead | contacted | qualified | proposal | negotiation | won | lost`
- `ProspectSource`: `referral | upwork | fiverr | linkedin | cold_outreach | website | other`
- `ActivityType`: `note | call | email | meeting | proposal | stage_change`
- `FollowUpChannel`: `email | call | linkedin | meeting | other`
- `ProjectStatus`: `planning | active | on_hold | completed | cancelled`
- `InvoiceStatus` (stored): `draft | sent | paid`; as returned it may also be `overdue` (a `sent` invoice whose `dueDate` is before today in the user's timezone)
- `InvoiceFilter` (`GET /api/invoices?status=`): `draft | sent | overdue | paid | outstanding` (`sent` = not yet due; `outstanding` = sent incl. overdue)

## Entities (as returned by the API)

```ts
User { id, name, email, hourlyRate: number, currency: string /* 'USD' */, timezone: string /* IANA, default 'UTC' */,
  // billing profile (printed on invoices; defaults for new invoices):
  businessName: string|null, businessAddress: string|null /* multi-line */, taxId: string|null, paymentInstructions: string|null,
  defaultTaxRate: number /* percent 0-100, default 0 */, paymentTermsDays: number /* 0-365, default 14 */,
  createdAt }

Task {
  id, title, description: string|null, status: TaskStatus, priority: TaskPriority,
  dueDate: string|null /* YYYY-MM-DD */, estimateMinutes: number|null,
  projectId: string|null, prospectId: string|null, parentId: string|null,
  tags: string[], position: number, completedAt: string|null, createdAt, updatedAt,
  // denormalised for display (always present, may be null):
  projectName: string|null, prospectName: string|null,
  subtaskCount: number, subtaskDoneCount: number, trackedMinutes: number,
  // Round 3 (recurring tasks):
  recurrence: TaskRecurrence|null, recurrenceLabel: string|null /* "Every 2 weeks on Mon, Thu" */,
  nextOccurrence: { id, dueDate: string|null }|null /* the occurrence created when this one was completed */
}

Prospect {
  id, name, company: string|null, email: string|null, phone: string|null, website: string|null,
  source: ProspectSource, stage: ProspectStage, value: number /* estimated deal value */,
  probability: number /* 0-100 */, tags: string[], notes: string|null,
  lastContactedAt: string|null, lostReason: string|null, position: number,
  createdAt, updatedAt,
  // computed by backend:
  score: number /* 0-100 lead score */, nextFollowUpAt: string|null, openTaskCount: number
}

ProspectDetail extends Prospect { activities: Activity[] /* newest first */, followUps: FollowUp[], tasks: Task[], projects: Project[] }

Activity { id, prospectId, type: ActivityType, content: string, occurredAt, createdAt }

FollowUp { id, prospectId, prospectName: string, title, channel: FollowUpChannel, dueAt /* timestamp */, done: boolean, completedAt: string|null, createdAt }

Project {
  id, name, description: string|null, status: ProjectStatus, prospectId: string|null, prospectName: string|null,
  budget: number|null, hourlyRate: number|null, color: string /* hex */, startDate: string|null, dueDate: string|null,
  createdAt, updatedAt,
  // computed:
  taskCount: number, doneTaskCount: number, trackedMinutes: number, billableMinutes: number /* billable tracked time; earnings and budget use this */
}

TimeEntry { id, description: string|null, taskId: string|null, taskTitle: string|null, projectId: string|null, projectName: string|null,
  startedAt, endedAt: string|null /* null = running */, minutes: number, billable: boolean,
  invoiceId: string|null, invoiceNumber: string|null /* set once billed on an invoice; billed entries are locked */, createdAt }

Conversation { id, title, titleSource: 'auto'|'ai'|'user' /* Round 2 */, createdAt, updatedAt }
ChatMessage { id, conversationId, role: 'user'|'assistant', content: string, events: AgentEvent[] /* tool calls etc. for assistant msgs */,
              run: RunStats|null /* Round 2, assistant only */, feedback: 'up'|'down'|null /* Round 2 */, createdAt }
```

## Backend REST (`/api`)

### Health & auth
- `GET /api/health` → `{ status: 'ok', ai: { enabled: boolean } }`
- `POST /api/auth/register` `{ name, email, password (min 8), timezone? (IANA, default 'UTC'; the web app sends the device's zone) }` → `{ accessToken, user }`. `409` when the address is the demo account's (`demo@freelancepilot.app`, any case), which is reserved.
- `POST /api/auth/login` `{ email, password }` → `{ accessToken, user }`
- `GET /api/auth/me` → `User`
- `PATCH /api/auth/me` `{ name?, hourlyRate?, currency?, timezone?, businessName?, businessAddress?, taxId?, paymentInstructions?, defaultTaxRate? (0-100), paymentTermsDays? (int 0-365) }` → `User`
- `POST /api/auth/demo` → `{ accessToken, user }` creates/resets a demo account filled with sample data (only when `ALLOW_DEMO=true`, default true in dev)

### Tasks
- `GET /api/tasks?status=&priority=&projectId=&prospectId=&parentId=&q=&due=today|overdue|week|none&includeDone=true|false&tag=&recurring=true|false` → `Task[]` (default excludes subtasks unless `parentId` given; sorted by status, position; `tag` is an exact, case-insensitive tag match)
- `POST /api/tasks` `{ title, description?, status?, priority?, dueDate?, estimateMinutes?, projectId?, prospectId?, parentId?, tags?, recurrence? }` → `Task` (see Round 3 for `recurrence`)
- `GET /api/tasks/:id` → `Task & { subtasks: Task[] }`
- `PATCH /api/tasks/:id` (any create field) → `Task` (setting status `done` sets `completedAt`)
- `DELETE /api/tasks/:id` → `{ ok: true }`
- `POST /api/tasks/reorder` `{ items: [{ id, status, position }] }` → `{ ok: true }`
- `POST /api/tasks/bulk` (Round 3) `{ ids: string[1-500], action: 'update'|'delete', patch? }` → `BulkTasksResult`

### Prospects
- `GET /api/prospects?stage=&source=&q=` → `Prospect[]` (sorted by stage order, position)
- `POST /api/prospects` `{ name, company?, email?, phone?, website?, source?, stage?, value?, probability?, tags?, notes? }` → `Prospect`
- `GET /api/prospects/:id` → `ProspectDetail`
- `PATCH /api/prospects/:id` → `Prospect` (a stage change auto-logs a `stage_change` activity; probability defaults by stage unless sent)
- `DELETE /api/prospects/:id` → `{ ok: true }`
- `POST /api/prospects/reorder` `{ items: [{ id, stage, position }] }` → `{ ok: true }`
- `GET /api/prospects/:id/activities` → `Activity[]`
- `POST /api/prospects/:id/activities` `{ type, content, occurredAt? }` → `Activity` (updates `lastContactedAt` for call/email/meeting/proposal)

### Follow-ups
- `GET /api/follow-ups?status=pending|done|overdue|today|all&prospectId=` → `FollowUp[]` (sorted by dueAt asc; default `pending`)
- `POST /api/follow-ups` `{ prospectId, title, channel?, dueAt }` → `FollowUp`
- `PATCH /api/follow-ups/:id` `{ title?, channel?, dueAt?, done? }` → `FollowUp`
- `DELETE /api/follow-ups/:id` → `{ ok: true }`

### Projects
- `GET /api/projects?status=` → `Project[]`
- `POST /api/projects` `{ name, description?, status?, prospectId?, budget?, hourlyRate?, color?, startDate?, dueDate? }` → `Project`
- `GET /api/projects/:id` → `Project & { tasks: Task[] }`
- `PATCH /api/projects/:id`, `DELETE /api/projects/:id`

### Time tracking
- `GET /api/time-entries?from=YYYY-MM-DD&to=YYYY-MM-DD&projectId=&taskId=` → `TimeEntry[]` (newest first)
- `POST /api/time-entries` `{ description?, taskId?, projectId?, startedAt, endedAt, billable? }` → `TimeEntry` (manual entry)
- `PATCH /api/time-entries/:id`, `DELETE /api/time-entries/:id` — on a **billed** entry (`invoiceId` set) only `description` may change; changing times/billable/task/project or deleting returns `409` (remove its line from the draft invoice, or delete the draft, first)
- `GET /api/time-entries/running` → `TimeEntry | null`
- `POST /api/time-entries/start` `{ description?, taskId?, projectId?, billable? }` → `TimeEntry` (stops any running timer first)
- `POST /api/time-entries/stop` → `TimeEntry | null`

### Dashboard & search
- `GET /api/dashboard/next-actions?limit=1..20` (default 8) → `NextActions` (Round 2, see below; works without AI)
- `GET /api/dashboard` →
```ts
{
  tasks: { total, open, dueToday, overdue, completedThisWeek },
  prospects: { total, active, won, lost, pipelineValue, weightedValue, winRate: number|null /* 0-100; null when no deal has closed */,
               byStage: { stage: ProspectStage, count: number, value: number }[] },
  followUps: { dueToday, overdue, upcoming: FollowUp[] /* next 5 pending */ },
  time: { minutesThisWeek, billableMinutesThisWeek, earningsThisWeek, byDay: { date: string, minutes: number }[] /* last 7 days */ },
  revenue: { wonThisMonth, wonByMonth: { month: 'YYYY-MM', value: number }[] /* last 6 months */,
             paidByMonth: { month: 'YYYY-MM', value: number }[] /* invoice totals by paid month, same 6 months */ },
  invoices: { outstanding, outstandingCount, overdue, overdueCount, paidThisMonth, draftCount, unbilledAmount, unbilledMinutes },
  todayTasks: Task[] /* open, due today or overdue, max 8 */,
  recentActivity: (Activity & { prospectName: string })[] /* max 8 */
}
```
- `GET /api/search?q=` → `{ tasks: Task[], prospects: Prospect[], projects: Project[] }` (max 5 each)

### AI (proxied to the AI service)
- `GET /api/ai/status?refresh=true|…` → `{ enabled: boolean, providers: string[] /* e.g. ['claude','groq'] */, primary: string|null }`. `enabled=false` when the AI service is unreachable or has no keys — the frontend then hides only the features that call a model (copilot, briefing, insights, task breakdown, email and proposal drafts, "ask the copilot" buttons); knowledge-base search (Retrieval playground), copilot memories and the usage report stay visible, since they work without a key. The answer is cached (`AI_STATUS_CACHE_MS`, 30 s; 5 s while unreachable); `refresh=true` re-checks the AI service first (Settings → "Check again"), and a `503 AI_DISABLED` from the AI service drops the cached value at once (Round 15).
- `GET /api/ai/conversations` → `Conversation[]` (newest first)
- `GET /api/ai/conversations/:id` → `Conversation & { messages: ChatMessage[] }`
- `DELETE /api/ai/conversations/:id` → `{ ok: true }`
- `PATCH /api/ai/conversations/:id` `{ title }` → `Conversation` (Round 2; sets `titleSource: 'user'`, never overwritten by generated titles)
- `PATCH /api/ai/messages/:id/feedback` `{ feedback: 'up'|'down'|null }` → `ChatMessage` (Round 2; assistant messages only, else `404`)
- `GET /api/ai/usage?days=1..90` (default 30) → `AiUsage` (Round 2)
- `GET|POST|PATCH|DELETE /api/ai/memories…` — long-term memory (Round 2, see below)
- `POST /api/ai/chat` → **Server-Sent Events** (`text/event-stream`). Body:
  `{ conversationId?: string, message?: string, action?: { id: string, approved: boolean }, context?: { page?: string, entityType?: 'task'|'prospect'|'project', entityId?: string }, retryOf?: string /* Round 10 */ }`
  Either `message` (a new user turn) or `action` (answer to a pending confirmation) is required.
  `retryOf` (Round 10) = id of the stored assistant message a regenerate replaces; when it is the conversation's last message and the user message before it has the same text, that answer is replaced and the user message is not stored again. Otherwise the turn is stored as new.
  Only one turn runs per conversation: a second request waits up to 3 s for the running one, then `409 { error: 'CONVERSATION_BUSY', message }` (Round 10).
- `POST /api/ai/insights/prospect/:id` → `{ summary: string, score: number, nextSteps: string[], risks: string[], emailDraft?: { subject, body } }`
- `POST /api/ai/briefing` → `{ greeting: string, summary: string, focus: { title: string, reason: string, taskId?: string, prospectId?: string }[], warnings: string[] }`
- `POST /api/ai/tasks/:id/breakdown` `{ create?: boolean }` → `{ subtasks: { title: string, estimateMinutes: number }[], created: Task[] }`
- `POST /api/ai/draft-email` `{ prospectId, purpose: 'follow_up'|'proposal'|'intro'|'thank_you'|'custom', notes? }` → `{ subject: string, body: string }`
- All AI routes that call a model return `503 { statusCode: 503, message: 'AI is not configured', error: 'AI_DISABLED' }` when AI is off. Routes over stored data (conversations, feedback, usage, memories) always work.

## Agent event stream (SSE)

Each event is one line `data: <json>\n\n`. The backend forwards the AI service's events unchanged and adds `conversation` first.

```ts
type AgentEvent =
 | { type: 'conversation', conversationId: string, messageId: string } // backend only, first event; messageId = id the assistant message will be stored under (Round 2)
 | { type: 'start', provider: string, model: string }
 | { type: 'status', text: string }                            // short progress line, e.g. "Looking at your pipeline…"
 | { type: 'text', delta: string }                             // assistant text, streamed
 | { type: 'tool_call', id: string, name: string, input: object }
 | { type: 'tool_result', id: string, name: string, ok: boolean, summary: string, data?: any, durationMs?: number /* Round 2 */ }
 | { type: 'confirm', id: string, name: string, input: object, summary: string } // destructive step waiting for the user; stream ends after this
 | { type: 'plan', steps: PlanStep[] }                        // Round 2: the agent's plan, re-sent in full on every update
 | { type: 'title', title: string }                           // Round 2: generated conversation title (first turn only)
 | ({ type: 'run' } & RunStats)                               // Round 2: run telemetry, always the last event before `done`
 | { type: 'error', message: string }
 | { type: 'done' }
```
See "Agent depth (Round 2)" below for `PlanStep` and `RunStats`.

## AI service (internal, `http://localhost:8000`)

Every request except `/health` must carry `X-Internal-Key: <AI_SERVICE_KEY>` (shared secret from both `.env` files). The backend passes the end user's JWT as `userToken` in the body; tools call `BACKEND_URL` (default `http://localhost:3000/api`) with `Authorization: Bearer <userToken>`.

- `GET /health` → `{ status: 'ok', aiEnabled: boolean, providers: string[], primary: string|null }`
- `POST /v1/agent/chat` (SSE, events above). Body:
  `{ userToken, messages: { role: 'user'|'assistant', content: string }[], pendingAction?: { id, name, input }, actionDecision?: { id, approved: boolean }, context?: {...}, user?: { name, timezone, currency, hourlyRate } }`
  - `messages` is the prior history plus the new user message (plain text; tool details are not replayed).
  - When `actionDecision` is present, `pendingAction` holds the stored action; if approved, the service runs the tool, emits `tool_result`, then continues the loop so the agent can wrap up; if rejected, the agent acknowledges.
- `POST /v1/insights/prospect` `{ userToken, prospectId }` → same shape as backend route
- `POST /v1/briefing` `{ userToken, user? }`
- `POST /v1/tasks/breakdown` `{ userToken, taskId, create }`
- `POST /v1/draft-email` `{ userToken, prospectId, purpose, notes?, user? }`

### Agent tools (names are stable; the frontend shows friendly labels)
Read: `get_dashboard`, `list_tasks`, `get_task`, `list_prospects`, `get_prospect`, `list_follow_ups`, `list_projects`, `list_time_entries`, `search`, `get_receivables`, `list_invoices`, `get_invoice`, `get_unbilled_time`
Write: `create_task`, `update_task`, `complete_task`, `create_subtasks`, `create_prospect`, `update_prospect`, `move_prospect_stage`, `log_activity`, `schedule_follow_up`, `complete_follow_up`, `create_project`, `update_project`, `start_timer`, `stop_timer`, `log_time`, `create_invoice` (always a draft), `update_invoice_status`
Needs confirmation (emits `confirm` instead of running): `delete_task`, `delete_prospect`, `delete_project`, `bulk_update_tasks`, `delete_invoice` (drafts only)
Pure LLM (no backend write): `draft_email`, `plan_day`

---

## Knowledge base + RAG (added)

The agent is retrieval-augmented. It answers from the freelancer's own data: knowledge documents they add (proposals, SOWs, rate cards, case studies, meeting notes, email templates) **plus** their CRM records (prospect notes, activity logs, task/project descriptions).

### Backend entity
```ts
KnowledgeDoc { id, title, kind: 'note'|'proposal'|'contract'|'case_study'|'template'|'meeting'|'other',
  content: string /* markdown or plain text, max 200k chars */, tags: string[],
  prospectId: string|null, prospectName: string|null, projectId: string|null, projectName: string|null,
  wordCount: number, createdAt, updatedAt }
```
### Backend routes
- `GET /api/knowledge?q=&kind=&prospectId=&projectId=` → `KnowledgeDoc[]` (list omits `content`, includes `excerpt: string` first 240 chars)
- `POST /api/knowledge` `{ title, kind?, content, tags?, prospectId?, projectId? }` → `KnowledgeDoc`
- `POST /api/knowledge/upload` multipart `file` (.txt, .md, .markdown, .csv, .json, max 2 MB; UTF-8, UTF-16 with a byte-order mark, or Windows-1252) + optional `kind`, `prospectId`, `projectId` → `KnowledgeDoc`
- `GET /api/knowledge/:id`, `PATCH /api/knowledge/:id`, `DELETE /api/knowledge/:id`
- `GET /api/knowledge/corpus?since=<iso>` → `{ userId: string, generatedAt, deletedIds: string[], items: CorpusItem[] }` — everything the RAG index should hold for this user, used by the AI service to sync incrementally:
```ts
CorpusItem { id: string /* `${sourceType}:${entityId}` */, sourceType: 'doc'|'prospect'|'activity'|'task'|'project',
  entityId: string, title: string, text: string, updatedAt: string,
  metadata: { kind?: string, stage?: string, prospectId?: string|null, projectId?: string|null, tags?: string[], occurredAt?: string } }
```
  `deletedIds` lists corpus ids removed since `since` (backend keeps tombstones). With no `since`, returns everything.
  `since` must be an ISO 8601 date-time (`400` otherwise, Round 10). A task's `updatedAt` also moves when its parent task, prospect or project changes, since its text carries their names (Round 10).
- After any change to docs/prospects/activities/tasks/projects the backend fires (non-blocking, ignore failures) `POST {AI_URL}/v1/rag/sync {userToken}` so the index stays fresh.
- `GET /api/ai/rag/stats` → proxied `{ chunks, documents, lastSyncedAt, embedder: string }`
- `POST /api/ai/rag/search` `{ query, k?, sourceTypes? }` → proxied `{ query, rewrittenQueries: string[], results: RetrievedChunk[], timingsMs: Record<string, number> }` (powers a "retrieval playground" in the UI)
- `POST /api/ai/rag/reindex` → proxied, full rebuild for this user.

```ts
RetrievedChunk { chunkId, corpusId, sourceType, entityId, title, text /* chunk text */, score: number,
  scores: { bm25?: number, dense?: number, rrf?: number, rerank?: number }, metadata: object }
```

### New SSE event
`{ type: 'sources', items: { ref: number /* [1], [2] … used in the answer */, title, sourceType, entityId, snippet, score }[] }` — emitted after retrieval; the assistant cites with `[n]` markers that the UI turns into chips linking to the entity (prospect → `/prospects/:id`, task → task drawer, project → `/projects/:id`, doc/activity → `/knowledge/:id` or the prospect).

### New agent tool
`search_knowledge { query, sourceTypes?, prospectId?, projectId?, k? }` → retrieved chunks with refs.

### AI service routes
- `POST /v1/rag/sync {userToken}` · `POST /v1/rag/reindex {userToken}` · `GET|POST /v1/rag/stats {userToken}` · `POST /v1/rag/search {userToken, query, k?, sourceTypes?}`

---

## Invoices & receivables (Round 1)

### Entities
```ts
InvoiceItem { id, description: string, quantity: number /* hours for time lines */, unitPrice: number, amount: number /* round2(quantity × unitPrice) */,
  source: 'time' | 'manual', minutes: number|null /* tracked minutes behind a time line */ }

Invoice {
  id, number: string /* INV-YYYY-NNNN, sequential per user per issue year */, status: InvoiceStatus | 'overdue',
  prospectId: string|null, projectId: string|null, projectName: string|null,
  // client snapshot taken at creation (survives deleting the prospect):
  clientName: string, clientCompany: string|null, clientEmail: string|null, clientAddress: string|null,
  issueDate: 'YYYY-MM-DD', dueDate: 'YYYY-MM-DD', currency: string,
  taxRate: number /* percent */, discount: number /* absolute, before tax */,
  subtotal: number, taxAmount: number /* round2((subtotal − discount) × taxRate / 100) */, total: number,
  amountDue: number /* total, or 0 when paid */, daysOverdue: number,
  notes: string|null, sentAt: string|null, paidAt: string|null,
  itemCount: number, billedMinutes: number, createdAt, updatedAt
}

InvoiceDetail extends Invoice {
  items: InvoiceItem[] /* ordered */,
  from: { name, email, businessName, businessAddress, taxId, paymentInstructions } /* the user's current billing profile */,
  timeEntries: TimeEntry[] /* entries billed on this invoice, oldest first */
}

UnbilledView { minutes, amount, entryCount,
  groups: { projectId, projectName, prospectId, prospectName, minutes, amount, entryCount, rate, oldestStartedAt }[],
  entries?: (TimeEntry & { rate: number, amount: number })[] /* newest first, max 500 */ }

InvoiceSummary { currency, outstanding, outstandingCount, overdue, overdueCount, draftTotal, draftCount, paidThisMonth,
  paidByMonth: { month: 'YYYY-MM', value }[] /* last 6 months */,
  unbilled: { minutes, amount, entryCount },
  byClient: { key, clientName, clientCompany, prospectId, outstanding, overdue, invoiceCount, oldestDueDate, maxDaysOverdue }[] /* most overdue first */,
  otherCurrencies: { currency, outstanding, overdue, paidThisMonth, invoiceCount }[] /* sent/paid invoices in a currency other than `currency`; kept out of the headline figures */ }
```

Unbilled time = billable, finished entries with `minutes > 0` and no `invoiceId`. Rates: the project's `hourlyRate`, else the user's.

### Routes
- `GET /api/invoices?status=&prospectId=&projectId=&q=` → `Invoice[]` (newest issue date first; `q` matches number, client name or company)
- `GET /api/invoices/summary` → `InvoiceSummary` (who owes what; drives the Invoices page and the dashboard)
- `GET /api/invoices/unbilled?projectId=&prospectId=&from=&to=&entries=true|false` → `UnbilledView` (`prospectId` covers the client's projects and tasks; `from`/`to` are local days)
- `POST /api/invoices` → `InvoiceDetail` (always created as `draft`). Body:
  `{ prospectId?, projectId?, clientName?, clientCompany?, clientEmail?, clientAddress?, issueDate? (default today), dueDate? (default issue + paymentTermsDays), taxRate? (default user.defaultTaxRate), discount?, notes?,
     items?: { description, quantity, unitPrice }[] /* fixed lines */,
     timeEntryIds?: string[] /* bill exactly these */ | includeUnbilledTime?: boolean /* bill all unbilled time in scope; needs projectId or prospectId */, from?, to? }`
  - Time is grouped into one line per task at a rate (task-less time: one line per project at a rate), quantity = hours rounded to 2 decimals.
  - `400` when there is nothing to bill, no client name (and no prospect), `dueDate < issueDate`, or the discount exceeds the subtotal. `409` when an explicit entry is already invoiced, still running or not billable.
- `GET /api/invoices/:id` → `InvoiceDetail`
- `PATCH /api/invoices/:id` `{ status?, paidAt?, clientName?, clientCompany?, clientEmail?, clientAddress?, issueDate?, dueDate?, taxRate?, discount?, notes?, items?: { id?, description, quantity, unitPrice }[] }` → `InvoiceDetail`
  - Content fields (client, issue date, tax, discount, items) are editable only while the invoice is (or is being reverted to) a draft → else `409`.
  - `items` replaces all lines; pass an existing `id` to keep a time line linked to its entries — time lines left out release their entries (unbilled again).
  - Transitions: `draft → sent | paid`, `sent → paid | draft`, `paid → sent`; others `409`. `paidAt` (≤ now) only with `paid`; it defaults to now.
- `DELETE /api/invoices/:id` → `{ ok: true }` — drafts only (`409` otherwise); releases its time entries.
- Deleting a prospect or project keeps its invoices (the link is set to `null`; the client snapshot stays).

### Agent tools (AI service)
- `get_receivables` — "who owes me money": totals, per-client balances (most overdue first) and the open invoices.
- `list_invoices { status?, prospectId?, projectId?, q? }`, `get_invoice { invoiceId }`, `get_unbilled_time { projectId?, prospectId?, from?, to? }`
- `create_invoice { projectId?, prospectId?, includeUnbilledTime?, from?, to?, items?, clientName?, clientCompany?, clientEmail?, issueDate?, dueDate?, taxRate?, discount?, notes? }` — creates a **draft**; with a project/client scope and no items it bills the unbilled time.
- `update_invoice_status { invoiceId, status: 'draft'|'sent'|'paid', paidAt?: 'YYYY-MM-DD' | ISO-8601 }` (a bare date means noon in the user's timezone)
- `delete_invoice { invoiceId }` — needs confirmation; drafts only.

---

## Agent depth (Round 2)

### Entities
```ts
PlanStep { id: 's1'…'s8', title: string /* ≤120 chars */, status: 'pending'|'in_progress'|'done'|'skipped' }

RunStats {
  provider: string|null, model: string|null, steps: number /* model turns */,
  inputTokens, outputTokens, cacheReadTokens: number,
  latencyMs: number, firstTokenMs: number|null,
  toolsOffered: number|null, toolSelection: 'auto'|'fallback'|null,   // dynamic tool selection
  tools: { id, name, ok: boolean, ms: number }[],
  retrieval: { searches, cacheHits, ms },
  guardrails: { flagged: number /* untrusted texts with injection signals, fenced */, blocked: number /* write calls with ungrounded ids */, signals: string[] },
  memory: { used: number /* memories put in the prompt */, saved: number },
  plan: boolean, outcome: 'ok'|'error'|'confirm'|'stopped'
}

Memory { id, content: string /* 3-500 chars */, category: 'preference'|'fact'|'client'|'style'|'other', source: 'user'|'agent', pinned: boolean, createdAt, updatedAt }

NextAction {
  id: '<kind>:<entityId>', kind: 'stop_long_timer'|'chase_invoice'|'overdue_follow_up'|'overdue_task'|'send_draft_invoice'|'bill_unbilled_time'|'revive_cold_deal'|'project_deadline',
  priority: 'high'|'medium'|'low' /* score ≥70 / ≥50 / else */, score: number /* 0-100 */, title: string, reason: string,
  entity: { type: 'invoice'|'prospect'|'task'|'project'|'time_entry', id, name } | null,
  href: string /* app route; tasks use /tasks?task=<id> (Round 14) */, prompt: string /* ready-made copilot request */
}
NextActions { generatedAt: ISO, items: NextAction[] /* score desc, one per entity */ }

AiUsage {
  days, from: ISO, runs, conversations, inputTokens, outputTokens, cacheReadTokens,
  avgLatencyMs, p95LatencyMs, avgFirstTokenMs: number|null, avgSteps, errorRate /* 0-100 */, toolCalls, toolErrors,
  feedback: { up, down }, retrieval: { searches, cacheHits, cacheHitRate /* 0-100 */ },
  guardrails: { flagged, blocked }, memory: { used, saved },
  byProvider: { provider, runs, inputTokens, outputTokens, avgLatencyMs }[],
  topTools: { name, calls, errors, avgMs }[] /* max 8 */,
  byDay: { date: 'YYYY-MM-DD', runs, tokens }[] /* every day of the window, user's timezone */
}
```

### Memory routes
- `GET /api/ai/memories?q=&category=` → `Memory[]` (pinned first, then most recently updated)
- `POST /api/ai/memories` `{ content, category?, source?, pinned? }` → `Memory & { created: boolean }` — `201` when new, `200` when an identical memory (case/whitespace/trailing punctuation-insensitive) already existed (it is refreshed). `400` for content that looks like a secret (passwords, API keys, card numbers, private keys, JWTs). At most 200 memories per user: the oldest unpinned one is dropped.
- `PATCH /api/ai/memories/:id` `{ content?, category?, pinned? }` → `Memory` (`400` if the new content duplicates another memory)
- `DELETE /api/ai/memories/:id` → `{ ok: true }` · `DELETE /api/ai/memories` → `{ ok: true, deleted: number }`

### Chat persistence
- The backend stores the `run` event (sanitised, bounded) on the assistant message as `run`, not in `events`; `plan` events are stored in `events` so history shows the final plan.
- A `title` event sets the conversation title unless the user renamed it (`titleSource: 'user'`); generated titles get `titleSource: 'ai'`.

### AI service behaviour
- **Memory**: each turn loads `GET /ai/memories`, ranks them (pinned first, then relevance to the last two user messages, category priors; ≤10 memories / ~1.8k chars) and puts them in the system prompt inside `<memory id=… category=…>` fences. Best effort: no memories when the route fails.
- **Planning**: multi-step requests (heuristic) get a nudge to call `update_plan` first; the tool emits `plan` events.
- **Tool selection** (`AGENT_TOOL_SELECTION=auto|all`, default `auto`): BM25 over tool names, trigger words and descriptions picks ~10 relevant tools plus a fixed core set, dependencies (e.g. `create_invoice` → `get_unbilled_time`) and tools for the open record; vague follow-ups fall back to all tools. Scripted eval: `python -m app.evals` (51 scenarios since Round 3; recall 100%, ~18 of 46 tools offered).
- **Guardrails** (`AGENT_GUARDRAILS`, default on): tool results, passages and memories are scanned for prompt-injection signals, defanged (fake delimiters / chat-template tokens / role lines) and fenced; flagged tool results carry a `securityNote`. Write and confirmation tools may only target UUIDs seen in this run (tool results, the open record, the conversation, memories) — others fail with an error telling the model to look the record up, before any backend call or confirmation.
- **Titles** (`AGENT_AUTO_TITLE`, default on): on the first turn a cheap provider writes a 3-6 word title concurrently with the answer (heuristic fallback).
- **Retrieval cache** (`RAG_CACHE_TTL_SECONDS`=180, `RAG_CACHE_SIZE`=512): per user and index version (any re-index or sync change invalidates), keyed by normalised query stems; near-duplicate queries (Jaccard ≥ 0.85 over ≥3 stems) hit too. Degraded (keyword-only) results are never cached. Search results include `cache: 'hit'|'near'|null`.

### New agent tools
- Read: `get_next_actions { limit? }` (calls `GET /dashboard/next-actions`), `list_memories { q?, category? }`
- Write: `remember { content, category? }` (source `agent`), `forget_memory { memoryId }`
- Meta (no backend call): `update_plan { steps: { title, status? }[] }` → emits `plan`


## Daily productivity (Round 3)

### Entities
```ts
TaskRecurrence {
  freq: 'daily'|'weekly'|'monthly', interval: number /* 1-365: every N days/weeks/months */,
  weekdays: number[] /* weekly only: ISO 1=Mon … 7=Sun; [] = the due date's weekday */,
  monthDay: number|null /* monthly only, 1-31; clamped to short months (31st → Feb 28/29 → Mar 31) */,
  until: string|null /* YYYY-MM-DD, last date an occurrence may fall on */
}
// Input: { freq, interval?, weekdays?, monthDay?, until? } — normalised (sorted unique weekdays, monthDay from the due date).

BulkTasksResult { ok: true, updated: number, deleted: number, spawned: number /* next occurrences created */, tasks: Task[] /* updated tasks */ }

CalendarItem {
  id: '<type>:<entityId>', type: 'task'|'follow_up'|'invoice'|'project', entityId,
  title: string /* invoices "INV-2026-0004 due", projects "<name> deadline" */, date: 'YYYY-MM-DD' /* user's timezone */,
  time: 'HH:mm'|null /* follow-ups */, done: boolean, overdue: boolean, subtitle: string|null /* project, prospect or client */,
  priority: TaskPriority|null, color: string|null /* project colour */, amount: number|null /* invoice amount due */,
  recurrence: string|null /* task recurrence label */, movable: boolean /* false for paid invoices */,
  href: string /* app route; tasks use /tasks?task=<id> */
}
CalendarView { from, to, today: 'YYYY-MM-DD', items: CalendarItem[] /* date, then open before done, time, title */ }

Notification {
  id: string /* stable, date-stamped: 'task_overdue:<id>:<dueDate>' (moving the date re-notifies) */,
  kind: 'task_overdue'|'task_due'|'follow_up_overdue'|'follow_up_due'|'invoice_overdue'|'timer_running'|'project_due',
  severity: 'danger'|'warning'|'info', title, body, at: ISO, href: string,
  entity: { type: 'task'|'follow_up'|'invoice'|'time_entry'|'project', id }, read: boolean
}
NotificationFeed { generatedAt: ISO, unread: number, items: Notification[] /* unread first; severity, then newest; max 60 */ }

SavedView { id, scope: 'tasks'|'prospects', name: string /* 1-60, unique per scope (case-insensitive) */, filters: Record<string,string>, position, createdAt, updatedAt }
// filter keys — tasks: q, priority, projectId, prospectId, due, tag, recurring, view, done · prospects: q, source, view
```

### Recurring tasks
- `recurrence` on create/update (`null` clears it). Subtasks can't repeat (`400`); `until` before the due date is `400`.
- When a repeating task becomes `done` (PATCH, bulk or board reorder), the next occurrence is created in the same transaction: same title, description, priority, estimate, project/prospect, tags and rule, subtasks copied as `todo`, due on the next date after the completed due date that is **after today** (missed occurrences are skipped, so finishing a daily task a week late creates one task, not seven). No occurrence after `until`. The completed task's `nextOccurrence` points at it.
- Un-completing (done → anything else) deletes that next occurrence if it is untouched (still `todo`, never edited, no time tracked, untouched subtasks); otherwise it stays.

### Routes
- `POST /api/tasks/bulk`: one transaction, all ids must be the user's (`404` otherwise). `update` applies `patch` `{ status?, priority?, dueDate?, projectId?, prospectId?, tags?, addTags? }` (`400` when empty; status changes spawn next occurrences); `delete` removes the tasks and their subtasks (time entries are unlinked).
- `GET /api/calendar?from=&to=&types=task,follow_up,invoice,project` → `CalendarView` (range ≤ 92 days, `to ≥ from`; `400` otherwise).
- `POST /api/calendar/reschedule` `{ type, id, date }` → `CalendarItem`: tasks/projects/invoices get the new due date, follow-ups keep their local time of day; paid invoices `409`.
- `GET /api/notifications` → `NotificationFeed`, computed live from overdue/due-today tasks, follow-ups due today or overdue, overdue invoices, timers running ≥ 4 h and project deadlines within 3 days.
- `POST /api/notifications/read` `{ ids?: string[] } | { all: true }` → `NotificationFeed` (`400` if neither; unknown ids ignored; read marks older than 30 days are pruned). `POST /api/notifications/unread` `{ ids }` → `NotificationFeed`.
- `GET /api/views?scope=` → `SavedView[]` (position order) · `POST /api/views` `{ scope, name, filters }` → `201 SavedView` (`400` unknown filter keys, `409` duplicate name, max 30 per scope) · `PATCH /api/views/:id` `{ name?, filters?, position? }` · `DELETE /api/views/:id` → `{ ok: true }`.

### Agent tools (AI service)
- Read: `get_agenda { from?, to?, types? }` (default today … +6 days, ≤ 92 days; grouped by day), `get_notifications { unreadOnly? }`.
- Write: `reschedule_item { type, id, date }` (calls `/calendar/reschedule`).
- `create_task` / `update_task` accept `recurrence` (`null` stops repeating); `complete_task` reports the next due date; `bulk_update_tasks` is now one atomic `POST /tasks/bulk` call (all or nothing) and reports how many repeating tasks were rescheduled.

### Frontend behaviour
- `?task=<id>` on any page opens the task drawer (used by notifications, calendar items and shared links).
- Deletes of tasks, follow-ups and time entries are undoable: the rows hide at once, the API call runs after a 5 s Undo toast (flushed with `keepalive` on page exit).

## CRM and pipeline intelligence (Round 4)

### Entities
```ts
// Prospect gains:
Prospect {
  ...,
  expectedCloseDate: 'YYYY-MM-DD'|null,   // input on create/update (null clears it)
  stageChangedAt: ISO|null,               // set whenever the stage changes (board, PATCH, merge)
  daysInStage: number,                    // computed, user's timezone
  stale: StaleInfo|null                   // computed, open deals only
}
StaleInfo { reason: 'close_date_passed'|'no_contact'|'stuck_in_stage', days: number, label: string }
// Precedence: close date before today → no contact for longer than the stage allows (lead 14, contacted 10,
// qualified 14, proposal 10, negotiation 7 days) with no future follow-up → same stage for > 30 days (lead 45).

PipelineAnalytics {
  generatedAt: ISO, months: number /* cohort window, 1-36, default 6 */, from: 'YYYY-MM-DD', today: 'YYYY-MM-DD',
  summary: { openDeals, pipelineValue, weightedValue, won, lost, winRate: number|null /* percent 0-100 */, wonValue,
             avgDealSize: number|null, avgCycleDays: number|null, staleCount, staleValue, weightedNext90Days },
  funnel: { stage, reached, value, current, conversion: number|null /* percent of the previous step; null for lead */ }[],
  velocity: { stage, avgDays: number|null, medianDays: number|null, samples, openDeals, openAvgDays: number|null }[],
  bySource: { source, deals, open, won, lost, winRate: number|null /* percent */, wonValue, pipelineValue, avgDealSize: number|null }[],
  forecast: { months: { month: 'YYYY-MM', won, weighted, bestCase, deals, overdueDeals }[] /* current + 5 */,
              unscheduled: { deals, value, weighted } /* open deals without a close date */ },
  lostReasons: { reason, count, value }[],
  staleDeals: (StaleInfo & { id, name, company, stage, value, probability })[]
}
// Cohort = deals created in the window. Stage history comes from stage-change activities
// ("Stage changed from X to Y"); a deal "reached" every stage up to its furthest one.

DuplicateGroup { reason: 'same_email'|'same_phone'|'same_name_company'|'same_name', label: string, prospects: Prospect[] /* oldest first */ }
// MERGE_FIELDS: name, company, email, phone, website, source, stage, value, probability, expectedCloseDate, lostReason

ImportPreview {
  entity: 'prospects'|'tasks', headers: string[], mapping: Record<fieldKey, header>, suggestedMapping: Record<fieldKey, header>,
  fields: { key, label, required }[], totalRows: number, counts: { new, duplicate, invalid },
  rows: { row: number /* 1-based data row */, status: 'new'|'duplicate'|'invalid', data: object, errors: string[], warnings: string[],
          duplicateOf: { id: string|null /* null = an earlier row of this file */, label, row: number|null }|null }[]   // first 200
}
ImportResult { entity, created, updated, skipped, invalid, errors: { row, message }[] }

TemplateList { variables: { name, description, example }[], templates: { id, title, tags, variables: string[], updatedAt }[] }
RenderedTemplate { templateId|null, title|null, prospectId|null, subject: string|null /* from a first "Subject:" line */, body,
                   variables: { name, value: string|null, missing: boolean }[], missing: string[] /* no value: shown as "[name]" */, unknown: string[] /* left as is */ }
// Syntax: {{prospect.firstName}}, {{prospect.company | "your team"}} (fallback). Variables: prospect.name, firstName, lastName,
// company, email, phone, website, stage, value (formatted), expectedCloseDate (long date); me.name, me.firstName, me.email,
// me.businessName; today.

GeneratedProposal {
  title, summary, markdown, sections: { heading, body }[] /* ≤ 8 */,
  pricing: { items: { label, amount, note? }[] /* ≤ 12 */, total: number /* computed by the AI service, not the model */, currency },
  timelineWeeks: number|null, assumptions: string[], nextStep: string|null,
  sources: { ref: number, title, source, date|null }[], warnings: string[]
}
```

### Routes
- `GET /api/prospects?stale=true` → only open deals that are going cold. Saved views (scope `prospects`) accept the `stale` key.
- `GET /api/prospects/analytics?months=6` → `PipelineAnalytics` (`months` 1-36).
- `GET /api/prospects/duplicates` → `DuplicateGroup[]` (exact email, phone with ≥ 7 digits, same normalised name + company, or same name when one of them has no company).
- `POST /api/prospects/:id/merge` `{ sourceId, fields?: Partial<Record<MergeField, 'target'|'source'>> }` → the merged `ProspectDetail`. One transaction: fields use the chosen side, else the target unless it is empty; tags and notes are combined; activities, follow-ups, tasks, projects, knowledge documents and invoices move to the target; a note records the merge; the source is deleted (and removed from the RAG index). `400` for merging into itself or an unknown field, `404` for ids that aren't the user's.
- `GET /api/export/:entity` (`prospects`|`tasks`) → `text/csv` with a UTF-8 BOM and `Content-Disposition: attachment; filename="<entity>-<date>.csv"`. Cells that start with `= + - @` are prefixed with `'` (CSV injection).
- `POST /api/import/:entity/preview` `{ csv, mapping? }` → `ImportPreview`. CSV is sent as JSON text (`,` `;` or tab separated, quoted fields, ≤ 950,000 chars, ≤ 2,000 rows; these routes accept JSON bodies up to 4 MB, all others 1 MB); headers are matched by synonyms when `mapping` is omitted. A quoted value that is never closed → `400` naming the line it opens on.
- `POST /api/import/:entity` `{ csv, mapping?, duplicates?: 'skip'|'update'|'create' }` → `ImportResult`. All valid rows in one transaction; invalid rows are skipped and reported. Duplicates: prospects by email or name + company; tasks by title + due date; repeats of an earlier row in the same file count as duplicates too, and so does a later row matching an existing record that an earlier row already matched (a record is updated at most once per import). Task `project`/`prospect` columns are matched by name.
- `GET /api/templates` → `TemplateList` (knowledge documents of kind `template`).
- `POST /api/templates/render` `{ templateId? | content?, prospectId? }` → `RenderedTemplate` (`400` when neither `templateId` nor `content`).
- `POST /api/ai/proposals` `{ prospectId, brief? (≤ 4000) }` → `GeneratedProposal`, proxied to the AI service `POST /v1/proposals/generate` (`503` when AI is off).
- `GET /api/dashboard/next-actions` adds kind `update_close_date` (open deal whose expected close date has passed).

### AI service
- `POST /v1/proposals/generate` `{ userToken, prospectId, brief?, user? }` → `GeneratedProposal`. Retrieval plan (local, no extra LLM call): the prospect's own history, past proposals, the rate card and case studies matching the prospect's tags; passages are fenced and numbered, citations to unknown numbers are removed. Warnings when the total differs from the deal value by more than 25%, when an hourly rate differs from the rate card by more than 20%, when nothing is priced, or when no past proposal or rate card was found.
- New agent tools — read: `get_pipeline_analytics { months? }`, `find_duplicate_prospects`, `list_templates`, `render_template { templateId, prospectId? }`; llm: `generate_proposal { prospectId, brief? }`; confirm: `merge_prospects { targetId, sourceId, fields? }` (shows a confirmation card naming both records before anything changes). `list_prospects` gains `stale`; `create_prospect`/`update_prospect` accept `expectedCloseDate`; compact prospect results include `expectedCloseDate`, `daysInStage` and the stale label.
- Evals: 59 scenarios (8 new for pipeline, proposals, templates and merges).

### Frontend behaviour
- `/pipeline` (`G L`): window tabs 3/6/12 months (`?months=`), KPIs, funnel, stage velocity, forecast chart, sources, lost reasons, going-cold list.
- Prospects page: "Going cold" filter (`?stale=true`), duplicates banner with a merge dialog, Import/Export menu (also on Tasks). Prospect page: expected close date, days in stage, stale badge, Templates dialog, "Write proposal" (AI only) and "Merge duplicate…".

## Production readiness and finish (Round 5)

### Entities
```ts
// User gains (PATCH /api/auth/me accepts it; null clears it):
User { ..., monthlyIncomeGoal: number|null /* 1 – 100,000,000, rounded to cents */ }
// Stored only (not returned): sessionVersion (int, bumped on password change / sign out everywhere),
// onboardingDismissedAt (ISO|null). Access tokens carry `sv`; a token whose sv differs → 401.

// DashboardData gains:
DashboardData { ..., goal: IncomeGoal|null /* null when no goal is set */ }
IncomeGoal {
  month: 'YYYY-MM', target,
  collected,         // invoices paid this month
  invoicedDue,       // sent/overdue invoices due by month end (incl. already overdue)
  pipelineWeighted,  // value × probability of open deals with expectedCloseDate ≤ month end
  projected,         // collected + invoicedDue + pipelineWeighted
  progress,          // collected / target, percent (1 decimal, may exceed 100)
  expectedProgress,  // share of the month elapsed, percent
  remaining, daysLeft /* incl. today, ≥ 1 */, neededPerDay,
  status: 'reached'|'on_track'|'behind'   // reached: collected ≥ target; on_track: projected ≥ target; else behind
}

Onboarding {
  steps: { id: 'profile'|'prospect'|'project'|'task'|'time'|'invoice'|'knowledge'|'goal'|'copilot', title, description, done, href }[],
  completed, total, progress /* 0-100 */, allDone, dismissed
}
// 'copilot' is only listed when AI is enabled. 'profile' is done when businessName or paymentInstructions is set, or hourlyRate ≠ 50.

Timesheet {
  from, to /* 'YYYY-MM-DD', inclusive */, timezone, currency,
  totals: { minutes, billableMinutes, nonBillableMinutes, amount /* billable only */, entries, days, activeDays },
  byProject: { projectId|null, projectName|null, color|null, clientName|null, minutes, billableMinutes, amount, entries }[], // most minutes first
  byTask: { taskId|null, taskTitle|null, projectName|null, minutes }[],   // top 25
  byDay: { date, minutes, billableMinutes }[],                           // every day in the range
  entries: { id, date, startedAt, endedAt, minutes, description|null, taskId|null, taskTitle|null, projectId|null,
             projectName|null, clientName|null, billable, rate /* project rate, else the user's */, amount, invoiceNumber|null }[],
  filters: { projectId|null, prospectId|null, billable: 'all'|'billable'|'non_billable' },
  project: { id, name }|null, client: { id, name, company|null }|null,
  freelancer: { name, businessName|null, email }
}

AccountExport {
  format: 'freelancepilot-export', version: 1, exportedAt: ISO, user: User, counts: Record<collection, number>,
  data: { prospects, activities, followUps, projects, tasks, timeEntries, invoices, invoiceItems, knowledgeDocs,
          conversations, chatMessages, memories, savedViews }   // rows as stored, without userId
}
```

### Routes
- `POST /api/auth/password` `{ currentPassword (1-128), newPassword (8-128) }` → `{ accessToken, user }`. Every other session is signed out (the returned token is the only valid one). `401 WRONG_PASSWORD` for a wrong current password, `400` when the new password equals the old one, `403` for the demo account. Same rate limit as login.
- `POST /api/auth/sessions/revoke` → `{ accessToken, user }`: signs out all other devices. `403` for the demo account (it is shared by every visitor).
- `GET /api/auth/export` → `AccountExport` with `Content-Disposition: attachment; filename="freelancepilot-export-YYYY-MM-DD.json"`.
- `DELETE /api/auth/me` `{ password }` → `{ ok: true, ragPurged: boolean }`. Deletes the account and every row it owns (no tombstones kept) and asks the AI service to purge its search index (`ragPurged` false when the AI service was unreachable; the index is per user and is never served to anyone else). `401 WRONG_PASSWORD`, `403` for the demo account.
- `GET /api/onboarding` → `Onboarding`; `PATCH /api/onboarding` `{ dismissed: boolean }` → `Onboarding`.
- `GET /api/reports/timesheet?from=&to=&projectId=&prospectId=&billable=all|billable|non_billable` → `Timesheet`. Defaults to the current week (Monday start, user's timezone). Only finished entries count. `prospectId` matches projects of that client and tasks linked to it. `400` when `to < from` or the range is over 366 days; `404` for a project/client that isn't the user's.
- `GET /api/reports/timesheet.csv` (same query) → `text/csv` with a BOM, `filename="timesheet-FROM-to-TO.csv"`. Columns: `Date, Project, Client, Task, Description, Hours, Billable, Rate (CUR), Amount (CUR), Invoice`, then a `Total` row.
- **AI rate limit**: `POST /api/ai/chat`, `/ai/insights/prospect/:id`, `/ai/briefing`, `/ai/tasks/:id/breakdown`, `/ai/draft-email`, `/ai/proposals`, `/ai/rag/search` and `/ai/rag/reindex` (Round 6) allow `AI_RATE_LIMIT` (default 30) requests per minute per account. Responses carry `X-RateLimit-Remaining-AI`; above the limit → `429 { error: 'AI_RATE_LIMITED', message }` with `Retry-After` (seconds).
- `TRUST_PROXY` (default `loopback`) sets Express `trust proxy`, so per-IP limits see real client addresses behind a reverse proxy.

### AI service
- `POST /v1/rag/purge` `{ userToken }` (keyed) → `{ status: 'purged', chunks: number }`: cancels pending syncs and removes the user's chunks and cached results.
- Requests larger than `MAX_REQUEST_BYTES` (default 2,000,000) → `413 { detail: { error: 'PAYLOAD_TOO_LARGE', message } }`, checked from `Content-Length` and, for bodies without one, while reading.
- Every response gets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` and (unless already set) `Cache-Control: no-store`.
- New agent tool — read: `get_timesheet { from?, to?, projectId?, prospectId?, billable? }` (hours by project and task, link `/timesheet`). `get_dashboard` results mention the income goal and its status. Evals: 62 scenarios.

### Frontend behaviour
- `/timesheet` (Time page → "Timesheet", command palette "Open timesheet"): period presets or a custom range, client/project and billable filters kept in the URL (`?range=last_month&projectId=…&billable=billable`), totals, entries grouped by day, by project, by day; Print (print layout with the freelancer's details) and Download CSV.
- Dashboard: "Getting started" checklist for new accounts (hide it there or toggle it in Settings), "Monthly income goal" card (paid / invoiced / likely bars with a pace marker).
- Settings: Account & security (change password with a strength meter, sign out other devices, export all data, delete account behind typing DELETE + password), Monthly income goal (`/settings#goal` focuses it), Getting started toggle.
- Long lists (prospects table, invoices, knowledge) render 50–100 rows at a time with "Show more" / "Show all".
- Screen readers hear the new page title after each navigation; the built `index.html` carries a Content-Security-Policy meta tag (script hashes computed at build time; set `VITE_CSP=off` to skip it).

## Bug fixes: auth, sessions and isolation (Round 6)

- `POST /api/auth/register` → `409` for the reserved demo address; `POST /api/auth/sessions/revoke` → `403` for the demo account.
- `POST /api/ai/rag/search` and `POST /api/ai/rag/reindex` count against the per-account AI rate limit (`429 AI_RATE_LIMITED`).
- Agent tools: every record id argument (`…Id`, `taskIds[]`) must match `^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`; anything else fails validation (`has an invalid format`) before a backend call. The AI service's backend client also refuses any path with a `.` or `..` segment.
- `POST /v1/rag/purge` waits for a sync of the same user that is already running, so a purge can't be undone by it.
- Frontend: a `401` signs the tab out only when it was answered to the token currently in use and isn't `WRONG_PASSWORD` (wrong current password now shows an inline error). Signing out (or the account changing, also from another tab) sends pending undoable deletes first and clears the copilot conversation, the focus session, open dialogs and the query cache. Tabs follow sign-in, sign-out and new tokens written by other tabs of the same browser.

## Bug fixes: dates, times and time zones (Round 7)

- Timestamp inputs (`POST/PATCH /api/follow-ups` `dueAt`, `POST/PATCH /api/time-entries` `startedAt`/`endedAt`, `POST /api/prospects/:id/activities` `occurredAt`, `PATCH /api/invoices/:id` `paidAt`): a value without an offset is local time in the user's timezone (it used to be the server's). A bare date means 09:00 local for `dueAt`, noon local for `occurredAt` and `paidAt` (or now, when the date is today and noon is still ahead) and local midnight for time entries. Week dates (`2026-W51-3`), ordinal dates (`2026-350`), basic formats (`20261218T1430`) and hour-only times, which used to fail with `500`, are `400`. `paidAt: null` is `400` (it used to be stored as 1970-01-01).
- Local midnight and wall-clock times are computed DST-safely in zones whose clocks skip midnight (e.g. `America/Santiago`, `America/Havana`): days, week and month windows start on the right day, and `POST /api/calendar/reschedule` moves a follow-up whose time falls in a DST gap forward by the gap (00:30 → 01:30) instead of onto the previous day.
- `GET /api/dashboard` `time.minutesThisWeek` / `earningsThisWeek` count Monday–Sunday of the current week only (time entered for next week no longer counts).
- `GET /api/prospects/analytics`: the look-back window starts at local midnight on the 1st of the first month (was UTC midnight).
- `GET /api/export/prospects|tasks`: "Last contacted", "Completed at" and "Created" are the user's local calendar days (were UTC days).
- `POST /api/auth/register`: the web app sends the device's IANA timezone, so a new account's "today", overdue and week boundaries match what the user sees.
- AI service: tool results reach the model with every UTC timestamp rewritten as local wall-clock time with its offset (`2026-12-17T09:00+05:30`), as do the data sent for the briefing, prospect insights, email drafts and proposals; the session prompt says so. `log_activity` answers an unreadable `occurredAt` with a clear error (was "Internal error"), and `update_invoice_status` with `paidAt` = today sends the current time before noon instead of a future noon the backend refuses.

## Bug fixes: money and numbers (Round 8)

- `PATCH /api/auth/me` with a new `currency` also moves the user's **draft** invoices to it; sent and paid invoices keep the currency they were issued in.
- `GET /api/invoices/summary`: `outstanding`, `overdue`, `paidThisMonth`, `paidByMonth` and `byClient` count only invoices in the summary `currency`; sent/paid invoices in other currencies are listed per currency in the new `otherCurrencies` array instead of being added to the same number. The dashboard income goal counts only invoices in the user's currency.
- `Project.billableMinutes` (new): billable tracked minutes, running billable timers included. Project earnings and budget use it; `trackedMinutes` still counts all time.
- `GET /api/dashboard` `prospects.winRate` is `null` (was `0`) when no deal has been won or lost yet.
- `PATCH /api/time-entries/:id` checks the 24-hour/future range only when `startedAt` or `endedAt` changes, so a forgotten timer longer than 24 hours can still be renamed, re-assigned or marked (non-)billable.
- Time entries on a task that belongs to a project but carry no `projectId` are billed at that project's rate everywhere (unbilled time, invoice lines from time, dashboard earnings), as the timesheet already did, and invoice lines name that project.
- `GET /api/tasks?due=week` = today through Sunday of the current week (was a rolling 7 days).
- Completing a monthly recurring task whose rule has no `monthDay` pins the rule to the anchor's day of month (due date, else today), so the series no longer drifts to the 28th after a short month.
- `POST /api/import/*` (CSV): timestamps with `Z` or an offset are converted to the user's local day; money cells accept dot thousands (`1.200.000`) and accounting brackets; a negative amount (`-500`, `(500)`) is left empty with a warning instead of being imported as positive or failing.
- Amounts in next actions, notifications and agent answers keep their cents (`1,234.50 USD`, `$0.40`) and use the invoice's own currency; `list_invoices` totals are given per currency. Proposals keep hours to 2 decimals and read European amounts (`1.234,50`).

## Bug fixes: the agent loop and its stream (Round 9)

- `POST /api/ai/chat`: `message` is trimmed before validation and storage; a message of only spaces or newlines is `400` (it used to be stored as an empty user turn and fail inside the AI service). The 1–8000 character limit applies to the trimmed text; the web app keeps a longer message in the box with a counter instead of sending it.
- `POST /api/ai/chat` stores the assistant message (and a new pending confirmation, title and `updatedAt`) **before** it ends the response, so a client that approves a `confirm`, reloads the conversation or refetches the list as soon as the stream ends sees them (an immediate approve used to get `409`).
- When the AI service's stream stops in the middle of an SSE frame (connection dropped, or closed without `done`), the backend ends that frame with a blank line before its own `error` + `done` frames, so clients drop the broken frame and still get the error (the two used to merge into one unreadable event).
- Agent: a model turn cut off by the output limit or the context window (`stop: max_tokens`) no longer ends silently: the answer ends with a text note (`_I hit the length limit for one answer and had to stop here…_`), which is the whole answer when nothing else was streamed. The stream still ends with `run` + `done`.
- Agent: once a write or approved action has succeeded in a run, a later `error` (provider failure mid-answer, all providers unavailable, internal error) says the changes are saved and asks the user to continue instead of "Please try again"; the web app hides Retry/Regenerate for an answer that already completed a write step, since replaying the request would repeat it.
- Groq and Gemini streams that end without a finish reason are provider failures (fallback to the next provider when nothing was streamed yet, `error` otherwise) instead of a finished answer; a half-streamed tool call is never run.
- Tool-argument validation follows JSON Schema (ECMA-262) pattern semantics: `$` matches only at the very end, so ids, dates and times with a trailing newline are refused; `NaN` and `±Infinity` (accepted by Python's JSON parser) are refused for `number`/`integer` arguments.
- Web app: a stream that ends without `done`, `error` or `confirm` shows "The connection closed before the answer was complete"; a stored confirmation shows as approved (the action ran) or cancelled after a reload instead of "No longer pending".

## Bug fixes: the RAG pipeline and agent-loop leftovers (Round 10)

- `POST /api/ai/chat`: new optional `retryOf` (see above); the web app sends it on Regenerate after an answered message, so the user message is no longer stored twice. Two turns in one conversation (two tabs) no longer run at once: the second waits up to 3 s, then gets `409 CONVERSATION_BUSY`.
- AI rate limit: answering a confirmation (`action` with no `message`) is not counted against `AI_RATE_LIMIT` and is allowed when the limit is reached; the response still carries `X-RateLimit-Remaining-AI`.
- `GET /api/knowledge/corpus?since=` accepts only ISO 8601 date-times (`2026-W51-3`, `2026-350` or free text used to give `500`); subtasks are re-sent after their parent task, prospect or project changes.
- AI service RAG: tokenisation covers every script (Cyrillic, Greek, CJK, Arabic …; accents are folded only on Latin letters), so non-Latin text is searchable; the local embedder's id is now `local-hash-1024-v2` (the first sync after upgrading re-embeds everything once).
- Chunking: abbreviations are matched only as whole words; text without spaces (CJK, long URLs, base64) is split by size; oversized Markdown tables repeat their header row in each chunk and oversized code blocks keep their fences; headings such as `## C#` keep a trailing `#`.
- Retrieval: a query with no content words (`???`) or a zero query vector abstains instead of returning arbitrary chunks.
- Sync: `POST /v1/rag/reindex` rebuilds in place and keeps the existing index when fetching the corpus fails (it used to be emptied first); a change notification that arrives while a sync runs is synced right after instead of being lost. Purge also drops the user's cached query vectors.
- Citations: `[1; 2]` and ranges such as `[2-3]` are recognised; the citation guard expands and checks ranges, drops refs with no source and writes every kept marker as `[1, 2]`; a range spanning 10 or more refs (`[1-100]`) is left as plain text.
- Chat stream: when the 300-second request limit or an internal crash stops a run after a write, the `error` says the changes are saved and asks the user to continue (it used to say "Please try again").

## Bug fixes: web app state and data flow (Round 11)

No request or response shape changed. Client behaviour that relies on the contract:

- `POST /api/tasks/reorder` and `POST /api/prospects/reorder`: after a drag on the board the web app sends **only the moved card** with a `position` between those of its new visible neighbours (positions are real numbers), and renumbers the visible column only when its neighbours have equal positions. Cards hidden by a search, filter or saved view keep their positions (the whole visible column used to be renumbered `0…n-1`, which reshuffled the hidden cards).
- Every write and confirm tool the agent can run is listed in the web app's tool table with the caches it refreshes after a successful `tool_result`; `merge_prospects` was missing, so a merge done by the copilot left the merged-away prospect on screen. An AI-service test now checks the table against the tool registry.
- Agent `remember` / `forget_memory` and knowledge-base edits refresh only the memory list and the index stats, not the whole `ai` cache scope, so they no longer regenerate the daily briefing (`POST /api/ai/briefing`, a rate-limited model call).
- Stopping a timer at the end of a focus round that ended while the app was closed: `POST /api/time-entries/stop`, then `PATCH /api/time-entries/:id { endedAt }` with the moment the round ended.

## Bug fixes: forms, validation and keyboard handling (Round 12)

No request or response shape changed. Client behaviour that relies on the contract:

- `PATCH /api/prospects/:id` from the edit dialog sends `probability` only when the user changed the field, so a stage change made there gets the new stage's default probability from the server (it used to resend the old value, so a lead moved to Won stayed at 10%). An emptied field sends the stage default (`lead 10, contacted 20, qualified 40, proposal 60, negotiation 80, won 100, lost 0`); the dev mock API now uses the same table.
- The web app checks the documented limits before sending, instead of surfacing the `400` message: `estimateMinutes` a whole number 0–100,000, `probability` a whole number 0–100, invoice `discount` ≥ 0 and `clientEmail` a valid address, project `budget`/`hourlyRate` ≥ 0, and the text lengths (task title 300, prospect/project/document names 200, time-entry description 500, profile name 120).
- `PATCH /api/tasks/:id` from the task drawer: unsaved title, description and estimate edits are sent when the drawer closes (Escape, the close button, a link or another task), not only on blur.
- `POST /api/tasks/reorder` / `POST /api/prospects/reorder`: unchanged; the board keeps showing the dropped order until the optimistic cache update arrives.

## Bug fixes: backend robustness (Round 13)

No response shape changed. Behaviour the services and the web app can rely on:

- **Body limits.** `POST /api/import/:entity/preview` and `POST /api/import/:entity` accept JSON bodies up to 4 MB, so a CSV within the documented 950,000 characters always fits (accented text used to overflow the 1 MB limit at about half that). Every other route keeps the 1 MB limit.
- **Error messages** keep the documented `{ statusCode, message, error }` shape with stable wording: a malformed JSON body (or a bare `null`) → `400 "Malformed JSON body"`; a body over the limit → `413 "Request body is too large"`; the general rate limit (`RATE_LIMIT`, and `AUTH_RATE_LIMIT` on the auth routes) → `429 "Too many requests. Try again in N seconds."` (it used to be `"ThrottlerException: Too Many Requests"` and the parser's own text).
- **CSV import.** A quoted value that is never closed → `400` with `Line N opens a quoted value (") that is never closed…` (it used to swallow the rest of the file into one cell). In `duplicates: 'update'` mode a record is updated at most once; a later row that matches the same record is reported as a duplicate and skipped. Number cells accept units: task estimates `2h`, `1h 30m`, `1h30`, `1:30`, `90 min`, `1.5 hours` (bare numbers stay minutes); money `5k`, `$1.2M`. A cell that still can't be read is left empty with a warning, as before.
- **Tags** are capped at 20 everywhere a list is combined (bulk `addTags`, prospect merge, import update). The earlier tags win, so every stored record can be sent back through `PATCH` unchanged.
- **Search** (`q` on lists, `/api/search`, `/api/ai/memories?q=`, and the task `tag` filter) is case-insensitive for all Unicode letters, not only ASCII: `émilie` finds `Émilie`, `ÖLBERG` finds `Ölberg`.
- **Saved views** follow the records they filter on: merging a prospect points views filtered on the merged one at the target; deleting a prospect or project removes that filter key from views (other keys stay).
- **Time entries** keep their project: when a task gets a project, its entries that had none get it too (project totals, `/api/invoices/unbilled` and the timesheet agree); when a task is deleted, its entries keep the task's project (only `taskId` becomes `null`).
- **Knowledge upload** reads UTF-16 files with a byte-order mark (Excel/Notepad "Unicode") and Windows-1252 files (Excel "CSV", older Notepad) instead of rejecting them. The web app's CSV import reads the same encodings.

## Bug fixes: contracts between the services (Round 14)

Shapes are unchanged except where marked new. What each side can now rely on:

- **CSV export → import round trip.** The task import understands the export's own columns: **Repeats** (new field `recurrence`, kind `recurrence`) reads back every rule the export writes (`Daily`, `Weekly on Mon, Thu`, `Every 2 weeks on Mon until 2027-06-30`, `Monthly on day 31`, …); a cell that is not a repeat rule, or one that ends before the due date, imports a one-off task with a warning. **Completed at** (new field `completedAt`, kind `date`) keeps the completion day for tasks with status `done` (stored at noon in the user's time zone); it is ignored with a warning for other statuses and replaced by the import time when it lies in the future. Both work in `duplicates: 'update'` mode too. Previously every imported done task was completed "now" and its repeat rule was dropped.
- **`GET /api/dashboard/next-actions`**: `overdue_task` items link to `/tasks?task=<id>` (the task drawer), like notifications and calendar items; they linked to `/tasks`.
- **Agent tool `list_tasks`** sends `includeDone=false` unless the model passes `includeDone` or asks for `status: 'done'`, as its description always said (the backend includes done tasks by default, so finished work was listed as open).
- **Agent tool `get_receivables`** reports money owed in other currencies (`otherCurrencies` of `GET /api/invoices/summary`) after the headline figure, or on its own when nothing is owed in the user's currency (it used to answer "Nobody owes you money right now"). The model view gains `otherCurrencies`, and every compact invoice the tools return carries its `currency`.
- **Chat context.** The web app sends `context.entityType`/`entityId` only when the id is a UUID (a stale link such as `/prospects/abc` or `?task=xyz` made every chat turn fail with `400`), and cuts `context.page` to 300 characters.
- **Mock server (`VITE_MOCK=true`)** matches the backend with AI off: only routes that call a model (`POST /ai/chat`, `/ai/briefing`, `/ai/draft-email`, `/ai/proposals`, `/ai/insights/prospect/:id`, `/ai/tasks/:id/breakdown`) answer `503 AI_DISABLED`; conversations, feedback, usage, memories and the RAG routes keep working. Its task import keeps the mapped status and priority.

## Round 15 (bug round 10): final sweep

- `GET /api/ai/status?refresh=true` re-checks the AI service instead of answering from the backend's cache; any `503 AI_DISABLED` answer of the AI service (model routes and the chat stream) also drops the cached on/off state, so the next status read asks the AI service again instead of repeating "enabled" for up to 30 s.
- With AI off the web app hides only model-calling features: the Retrieval playground and the Settings memory and usage cards are shown (their routes always worked without a key).
- RAG corpus: `GET /api/knowledge/corpus?since=` returns every item (not only those with a newer `updatedAt`) when the user's records were replaced or rewritten after `since` without their timestamps moving: the demo reset (`POST /api/auth/demo` re-seeds with dates in the past) and a currency change (amounts in the text). Tombstones of the replaced rows are still listed in `deletedIds`. Internal field `users.corpusResetAt`; no response shape changed.
- Mock server (`VITE_MOCK=true`): `GET /export/prospects|tasks` writes the same columns, in the same order and cell format, as the real export.
- Docker: nginx accepts bodies up to 5 MB (the API's CSV import limit is 4 MB).
