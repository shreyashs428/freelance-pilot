# FreelancePilot — API (NestJS)

REST + SSE backend for FreelancePilot: tasks, prospect pipeline, follow-ups, projects, time tracking,
dashboard, a knowledge base, and a proxy to the agentic RAG AI service. All routes live under `/api`;
interactive docs at **http://localhost:3000/api/docs**. The binding contract is
[`../docs/API_CONTRACT.md`](../docs/API_CONTRACT.md).

Stack: NestJS 12 · TypeORM 0.3 · SQLite (better-sqlite3, WAL, foreign keys on) · JWT · class-validator ·
helmet · throttler · Swagger. Node 22+.

## Run it

### Windows (PowerShell)

```powershell
cd backend
npm install
copy .env.example .env
npm run start:dev
```

Optional: load the demo account from the command line with `npm run seed` (the app's
"Try the demo" button does the same through `POST /api/auth/demo`).

### macOS / Linux

```bash
cd backend
npm install
cp .env.example .env
npm run start:dev
```

The API listens on `http://localhost:3000/api`. The SQLite file is created at `./data/freelance-pilot.sqlite`.
AI features need the AI service (`../ai-service`) on `AI_SERVICE_URL` with the same `AI_SERVICE_KEY`
in both `.env` files; without it everything else works and `GET /api/ai/status` reports `enabled: false`.

### Scripts

| Script | What it does |
|---|---|
| `npm run start:dev` | Watch mode |
| `npm run build` / `npm run start:prod` | Compile to `dist/` and run `node dist/main` |
| `npm run seed` | Create or reset the demo account (`demo@freelancepilot.app`) with a realistic dataset |
| `npm test` | Unit tests (`src/**/*.spec.ts`) |
| `npm run test:e2e` | End-to-end tests (`test/*.e2e-spec.ts`, in-memory SQLite, fake AI service) |
| `npm run lint` | Type-check everything (`tsc --noEmit`) |

### Environment

See [`.env.example`](.env.example): `PORT`, `DATABASE_PATH`, `JWT_SECRET` (required when
`NODE_ENV=production`; a development fallback is used with a warning otherwise), `JWT_EXPIRES_IN`,
`CORS_ORIGIN` (comma-separated), `AI_SERVICE_URL`, `AI_SERVICE_KEY`, `ALLOW_DEMO`, `NODE_ENV`, plus optional
tuning (`RATE_LIMIT`, `AUTH_RATE_LIMIT`, `AI_RATE_LIMIT` (per-account limit on AI routes, default 30/min), `TRUST_PROXY` (Express `trust proxy`, default `loopback`), `RAG_SYNC_DEBOUNCE_MS`, `AI_STATUS_CACHE_MS`, `AI_TIMEOUT_MS`).

## Modules

| Module | Responsibility |
|---|---|
| `config` | Typed `AppConfig` over `.env` (via `@nestjs/config`) |
| `database` | TypeORM/SQLite setup, `DbService.write()` (serialised transactions), demo seed (`seed/`, `seed.cli.ts`) |
| `common` | Global JWT guard + `@Public()`, `@CurrentUser()` / `@AccessToken()`, error filter, validators, RAG-sync interceptor, time/text/SSE utilities |
| `auth` / `users` | Register, login, demo, `GET/PATCH /auth/me` (bcrypt cost 10, emails lower-cased, 10 req/min) |
| `tasks` | Tasks + one level of subtasks, Kanban positions, reorder, `completedAt`, recurrence rules (`recurrence.ts`), atomic bulk update/delete |
| `calendar` | One date-ranged feed of tasks, follow-ups, invoice due dates and project deadlines; reschedule by type |
| `notifications` | Live alert feed (pure rules in `notifications.ts`) with per-user read state |
| `views` | Saved filter presets for the tasks and prospects pages |
| `prospects` | Pipeline, activities, stage-change side effects, lead score, reorder |
| `follow-ups` | Follow-ups with pending/done/overdue/today filters |
| `projects` | Projects with task counts and tracked time |
| `time-entries` | Timers (start/stop/running) and manual entries |
| `dashboard` | Aggregated stats in the user's time zone |
| `search` | Case-insensitive search across tasks, prospects, projects (max 5 each) |
| `knowledge` | Knowledge docs, text uploads, the RAG corpus feed (`/knowledge/corpus`) and deletion tombstones |
| `ai` | AI status, SSE chat proxy with conversation history and confirmations, JSON features, RAG proxy, RAG freshness hook |
| `health` | `GET /api/health` |

Every row carries `userId` and every query is scoped to the caller; another user's id answers **404**.
Errors always have the shape `{ statusCode, message: string | string[], error }`.

### Data rules worth knowing

- Deleting a prospect deletes its activities and follow-ups and unlinks its tasks, projects and docs.
  Deleting a project unlinks its tasks, time entries and docs. Deleting a task deletes its subtasks and
  unlinks its time entries. Each deleted corpus item leaves a tombstone so `GET /knowledge/corpus?since=`
  can report `deletedIds`.
- A stage change (PATCH or reorder) logs a `stage_change` activity, sets the stage's default probability
  (lead 10, contacted 20, qualified 40, proposal 60, negotiation 80, won 100, lost 0) unless one is given,
  and sets/clears `wonAt` (used for revenue by month).
- Call, email, meeting and proposal activities move `lastContactedAt` forward (never backwards, never into the future).
- Starting a timer stops the running one. Minutes are rounded; entries of 30 s or more count at least 1 minute.
  Earnings use the project's hourly rate when set, otherwise the user's, billable time only.
- "Today", "this week" (Monday start) and the 7-day / 6-month series are computed in the user's IANA time zone.
- Completing a repeating task creates its next occurrence in the same transaction (missed dates are skipped;
  nothing after `until`). Un-completing it removes that occurrence again if it was never touched.

## Lead score

Deterministic, 0–100, computed per list with grouped queries (see `src/prospects/lead-score.ts`):

```
won  → 100        lost → 0
otherwise clamp(0, 99, round(
    stage weight          lead 5 · contacted 12 · qualified 20 · proposal 28 · negotiation 35
  + deal value  (0–20)    10 + 5·log2(value / median deal value), clamped; value 0 → 0; no median → 10
  + recency     (0–25)    25 · e^(−days since last contact / 14); never contacted → 0
  + engagement  (0–15)    min(15, 5·log2(1 + activities in the last 30 days)), stage changes excluded
  + follow-up   (+5)      a pending follow-up is scheduled in the future
  − overdue     (0–15)    5 per overdue pending follow-up, at most 15
))
```

The median is taken over the user's non-lost prospects with a value above 0, so each deal is judged
against the freelancer's own typical deal size.

## AI proxy

- `GET /api/ai/status` → `GET {AI}/health` (2 s timeout, cached 30 s; 5 s when unreachable).
- `POST /api/ai/chat` streams Server-Sent Events: a `conversation` event first, then the AI service's
  bytes unchanged (pings included). The stream is parsed on the side to store the assistant text and its
  `start/status/tool_call/tool_result/sources/confirm/error` events. A `confirm` is stored on the
  conversation; answering it with `{ conversationId, action: { id, approved } }` forwards
  `pendingAction` + `actionDecision` (409 if the id does not match what is pending). If the client
  disconnects, the upstream request is aborted.
- JSON features (insights, briefing, breakdown, draft email) check ownership first, then proxy with the
  caller's JWT as `userToken` (90 s timeout). AI service errors keep their status and code.
- RAG routes (`/ai/rag/stats|search|reindex`) work even when no LLM is configured; they answer 503 only
  when the AI service is unreachable or reports `RAG_DISABLED`.
- After writes to docs, prospects, activities, tasks or projects the backend fires a debounced
  (2 s per user) `POST {AI}/v1/rag/sync` so the index stays fresh. Tokens are never logged.

## Tests

`npm test` (unit: lead score, time-zone helpers, text utilities, SSE parser + stream collector, error
filter + AI error mapping, upload decoding, demo data) and `npm run test:e2e` (full app on in-memory
SQLite, including a fake AI service that streams SSE with pings and confirmations).

NestJS 12 publishes ESM-only packages; Jest runs them through `test/esm-transformer.js`, which compiles
them to CommonJS on the fly.
