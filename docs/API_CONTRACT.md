# FreelancePilot — API contract (v1)

Three services:

| Service | Tech | Port | Notes |
|---|---|---|---|
| `frontend/` | React 19 + Vite + TypeScript + Tailwind 4 | 5173 | Vite dev server proxies `/api` to the backend. Talks ONLY to the backend. |
| `backend/` | NestJS + TypeORM + SQLite (better-sqlite3) | 3000 | REST under `/api`. Owns all data, auth and conversation history. Proxies AI calls to the AI service. |
| `ai-service/` | FastAPI (Python 3.11+) | 8000 | Agent loop + tools. Tools call the backend REST API **with the end user's JWT**, so the agent can only touch that user's data. |

All JSON is camelCase. Timestamps are ISO-8601 strings (UTC, e.g. `2026-12-16T09:30:00.000Z`). Calendar-only dates (`dueDate`, `startDate`) are `YYYY-MM-DD` strings or `null`. IDs are UUID strings. Money is a plain number in the user's currency.

Errors from the backend: `{ "statusCode": 400, "message": "text or string[]", "error": "Bad Request" }`.

Auth: `Authorization: Bearer <accessToken>` on every `/api` route except `/api/auth/register`, `/api/auth/login`, `/api/health`.

---

## Enums

- `TaskStatus`: `todo | in_progress | review | done`
- `TaskPriority`: `low | medium | high | urgent`
- `ProspectStage`: `lead | contacted | qualified | proposal | negotiation | won | lost`
- `ProspectSource`: `referral | upwork | fiverr | linkedin | cold_outreach | website | other`
- `ActivityType`: `note | call | email | meeting | proposal | stage_change`
- `FollowUpChannel`: `email | call | linkedin | meeting | other`
- `ProjectStatus`: `planning | active | on_hold | completed | cancelled`

## Entities (as returned by the API)

```ts
User { id, name, email, hourlyRate: number, currency: string /* 'USD' */, timezone: string /* IANA, default 'UTC' */, createdAt }

Task {
  id, title, description: string|null, status: TaskStatus, priority: TaskPriority,
  dueDate: string|null /* YYYY-MM-DD */, estimateMinutes: number|null,
  projectId: string|null, prospectId: string|null, parentId: string|null,
  tags: string[], position: number, completedAt: string|null, createdAt, updatedAt,
  // denormalised for display (always present, may be null):
  projectName: string|null, prospectName: string|null,
  subtaskCount: number, subtaskDoneCount: number, trackedMinutes: number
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
  taskCount: number, doneTaskCount: number, trackedMinutes: number
}

TimeEntry { id, description: string|null, taskId: string|null, taskTitle: string|null, projectId: string|null, projectName: string|null,
  startedAt, endedAt: string|null /* null = running */, minutes: number, billable: boolean, createdAt }

Conversation { id, title, createdAt, updatedAt }
ChatMessage { id, conversationId, role: 'user'|'assistant', content: string, events: AgentEvent[] /* tool calls etc. for assistant msgs */, createdAt }
```

## Backend REST (`/api`)

### Health & auth
- `GET /api/health` → `{ status: 'ok', ai: { enabled: boolean } }`
- `POST /api/auth/register` `{ name, email, password (min 8) }` → `{ accessToken, user }`
- `POST /api/auth/login` `{ email, password }` → `{ accessToken, user }`
- `GET /api/auth/me` → `User`
- `PATCH /api/auth/me` `{ name?, hourlyRate?, currency?, timezone? }` → `User`
- `POST /api/auth/demo` → `{ accessToken, user }` creates/resets a demo account filled with sample data (only when `ALLOW_DEMO=true`, default true in dev)

### Tasks
- `GET /api/tasks?status=&priority=&projectId=&prospectId=&parentId=&q=&due=today|overdue|week|none&includeDone=true|false` → `Task[]` (default excludes subtasks unless `parentId` given; sorted by status, position)
- `POST /api/tasks` `{ title, description?, status?, priority?, dueDate?, estimateMinutes?, projectId?, prospectId?, parentId?, tags? }` → `Task`
- `GET /api/tasks/:id` → `Task & { subtasks: Task[] }`
- `PATCH /api/tasks/:id` (any create field) → `Task` (setting status `done` sets `completedAt`)
- `DELETE /api/tasks/:id` → `{ ok: true }`
- `POST /api/tasks/reorder` `{ items: [{ id, status, position }] }` → `{ ok: true }`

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
- `PATCH /api/time-entries/:id`, `DELETE /api/time-entries/:id`
- `GET /api/time-entries/running` → `TimeEntry | null`
- `POST /api/time-entries/start` `{ description?, taskId?, projectId?, billable? }` → `TimeEntry` (stops any running timer first)
- `POST /api/time-entries/stop` → `TimeEntry | null`

### Dashboard & search
- `GET /api/dashboard` →
```ts
{
  tasks: { total, open, dueToday, overdue, completedThisWeek },
  prospects: { total, active, won, lost, pipelineValue, weightedValue, winRate /* 0-100 */,
               byStage: { stage: ProspectStage, count: number, value: number }[] },
  followUps: { dueToday, overdue, upcoming: FollowUp[] /* next 5 pending */ },
  time: { minutesThisWeek, billableMinutesThisWeek, earningsThisWeek, byDay: { date: string, minutes: number }[] /* last 7 days */ },
  revenue: { wonThisMonth, wonByMonth: { month: 'YYYY-MM', value: number }[] /* last 6 months */ },
  todayTasks: Task[] /* open, due today or overdue, max 8 */,
  recentActivity: (Activity & { prospectName: string })[] /* max 8 */
}
```
- `GET /api/search?q=` → `{ tasks: Task[], prospects: Prospect[], projects: Project[] }` (max 5 each)

### AI (proxied to the AI service)
- `GET /api/ai/status` → `{ enabled: boolean, providers: string[] /* e.g. ['claude','groq'] */, primary: string|null }`. `enabled=false` when the AI service is unreachable or has no keys — the frontend then hides all AI UI.
- `GET /api/ai/conversations` → `Conversation[]` (newest first)
- `GET /api/ai/conversations/:id` → `Conversation & { messages: ChatMessage[] }`
- `DELETE /api/ai/conversations/:id` → `{ ok: true }`
- `POST /api/ai/chat` → **Server-Sent Events** (`text/event-stream`). Body:
  `{ conversationId?: string, message?: string, action?: { id: string, approved: boolean }, context?: { page?: string, entityType?: 'task'|'prospect'|'project', entityId?: string } }`
  Either `message` (a new user turn) or `action` (answer to a pending confirmation) is required.
- `POST /api/ai/insights/prospect/:id` → `{ summary: string, score: number, nextSteps: string[], risks: string[], emailDraft?: { subject, body } }`
- `POST /api/ai/briefing` → `{ greeting: string, summary: string, focus: { title: string, reason: string, taskId?: string, prospectId?: string }[], warnings: string[] }`
- `POST /api/ai/tasks/:id/breakdown` `{ create?: boolean }` → `{ subtasks: { title: string, estimateMinutes: number }[], created: Task[] }`
- `POST /api/ai/draft-email` `{ prospectId, purpose: 'follow_up'|'proposal'|'intro'|'thank_you'|'custom', notes? }` → `{ subject: string, body: string }`
- All AI routes return `503 { statusCode: 503, message: 'AI is not configured', error: 'AI_DISABLED' }` when AI is off.

## Agent event stream (SSE)

Each event is one line `data: <json>\n\n`. The backend forwards the AI service's events unchanged and adds `conversation` first.

```ts
type AgentEvent =
 | { type: 'conversation', conversationId: string }            // backend only, first event
 | { type: 'start', provider: string, model: string }
 | { type: 'status', text: string }                            // short progress line, e.g. "Looking at your pipeline…"
 | { type: 'text', delta: string }                             // assistant text, streamed
 | { type: 'tool_call', id: string, name: string, input: object }
 | { type: 'tool_result', id: string, name: string, ok: boolean, summary: string, data?: any }
 | { type: 'confirm', id: string, name: string, input: object, summary: string } // destructive step waiting for the user; stream ends after this
 | { type: 'error', message: string }
 | { type: 'done' }
```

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
Read: `get_dashboard`, `list_tasks`, `get_task`, `list_prospects`, `get_prospect`, `list_follow_ups`, `list_projects`, `list_time_entries`, `search`
Write: `create_task`, `update_task`, `complete_task`, `create_subtasks`, `create_prospect`, `update_prospect`, `move_prospect_stage`, `log_activity`, `schedule_follow_up`, `complete_follow_up`, `create_project`, `update_project`, `start_timer`, `stop_timer`, `log_time`
Needs confirmation (emits `confirm` instead of running): `delete_task`, `delete_prospect`, `delete_project`, `bulk_update_tasks`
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
- `POST /api/knowledge/upload` multipart `file` (.txt, .md, .markdown, .csv, .json, max 2 MB) + optional `kind`, `prospectId`, `projectId` → `KnowledgeDoc`
- `GET /api/knowledge/:id`, `PATCH /api/knowledge/:id`, `DELETE /api/knowledge/:id`
- `GET /api/knowledge/corpus?since=<iso>` → `{ userId: string, generatedAt, deletedIds: string[], items: CorpusItem[] }` — everything the RAG index should hold for this user, used by the AI service to sync incrementally:
```ts
CorpusItem { id: string /* `${sourceType}:${entityId}` */, sourceType: 'doc'|'prospect'|'activity'|'task'|'project',
  entityId: string, title: string, text: string, updatedAt: string,
  metadata: { kind?: string, stage?: string, prospectId?: string|null, projectId?: string|null, tags?: string[], occurredAt?: string } }
```
  `deletedIds` lists corpus ids removed since `since` (backend keeps tombstones). With no `since`, returns everything.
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
