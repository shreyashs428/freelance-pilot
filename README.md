# FreelancePilot

A task manager and prospect (lead → client) pipeline for freelancers, with an **agentic, retrieval-augmented AI copilot** that can read and change your data through tools.

| Service | Stack | Port |
|---|---|---|
| [`frontend/`](frontend/README.md) | React 19, Vite, TypeScript, Tailwind 4, TanStack Query, motion, dnd-kit, Recharts | 5173 |
| [`backend/`](backend/README.md) | NestJS 12, TypeORM, SQLite (better-sqlite3), JWT, Swagger | 3000 |
| [`ai-service/`](ai-service/README.md) | FastAPI, Claude / Groq / Gemini with fallback, hybrid RAG on SQLite FTS5 + vectors | 8000 |

```
Browser ──► React (5173) ──/api──► NestJS (3000) ──X-Internal-Key──► FastAPI agent (8000)
                                   │  SQLite: users, tasks, prospects,      │  LLM providers (Claude → Groq → Gemini)
                                   │  follow-ups, projects, time, docs,     │  RAG index (SQLite FTS5 + embeddings)
                                   │  conversations                         │
                                   ◄──────── tools call the REST API with the user's own JWT ────┘
```

In production (or `docker compose up`) the built React app is served by nginx on port 8080, which also proxies `/api`.

## What it does

- **Tasks:** kanban board and list, drag and drop, quick-add syntax (`Send invoice !high @tomorrow #billing`), subtasks, priorities, due dates, time tracked per task, **repeating tasks** (daily, weekdays, every N weeks on chosen days, monthly, with an end date; finishing one schedules the next), saved views, atomic bulk edits and a keyboard-driven list (`J`/`K`, `X`, `E`, `O`, `Del`). Deletes are undoable.
- **Calendar:** month and week views of tasks, follow-ups, invoice due dates and project deadlines; drag anything to another day to reschedule it (with undo) and add tasks straight onto a day.
- **Daily flow:** a notification inbox (overdue work, follow-ups due today, late invoices, forgotten timers, upcoming deadlines) with read state, and a **focus mode** (pomodoro rounds with breaks that tracks time to the task while you focus; `F`).
- **Prospects:** pipeline board from lead to won/lost, deal value and probability, expected close dates, a computed lead score, activity timeline (calls, emails, meetings, proposals), follow-up reminders, **going-cold detection** (close date passed, no contact for longer than the stage allows, stuck in a stage), duplicate detection with a field-by-field **merge**, and email/proposal **templates** with variables (`{{prospect.firstName}}`, fallbacks, missing-value warnings).
- **Pipeline insights** (`/pipeline`, `G L`): conversion funnel with the biggest drop-off, time in each stage with the bottleneck, a 6-month revenue forecast from close dates (won, weighted and best case), win rate and deal size by lead source, lost reasons and the deals going cold.
- **CSV import and export** for prospects and tasks: automatic column matching, a preview of new, duplicate and invalid rows, and a choice to skip, update or create duplicates; the import runs in one transaction.
- **Projects and time:** projects linked to clients, budgets, a live timer, manual entries, billable hours and earnings at your rate.
- **Invoices:** turn unbilled billable time (grouped per task at the right rate) and fixed line items into numbered invoices (`INV-2026-0001`) with tax and discounts; draft → sent → paid with automatic overdue status; billed time is locked; a polished invoice view that prints or saves to PDF from the browser; a "who owes you" receivables view; your business details and payment terms in Settings.
- **Knowledge base:** proposals, rate cards, SOWs, meeting notes and templates. These, plus your CRM notes and activity history, feed the AI's retrieval index.
- **Timesheets** (`/timesheet`): pick a week, a month or any range, filter by client, project or billable time, and get totals, hours by day and project, and a client-ready sheet to print or download as CSV.
- **Monthly income goal:** set a target in Settings and the dashboard shows paid, invoiced-and-due and likely-from-deals income against it, your pace for the month and how much you need per day.
- **Getting started:** new accounts get a checklist on the dashboard (rate, first prospect, project, task, time, invoice, knowledge, goal, copilot) that ticks itself off as you go; empty pages explain what to do next.
- **Account & security:** change your password (signs out every other device), sign out everywhere, export all your data as one JSON file, or delete the account and everything in it, including the AI search index.
- **Dashboard:** pipeline value, weighted value, win rate, revenue won vs. collected by month, receivables (outstanding, overdue, unbilled), hours this week, today's tasks and follow-ups, and a ranked **next best actions** list (invoices to chase, deals going cold, overdue work, time to bill) that works without AI.
- **AI copilot** (only shown when an AI key is configured):
  - Agent loop with 50+ tools: plans your day, reads your agenda and alerts, reschedules items, sets up repeating tasks, creates and updates tasks, moves deals, logs calls, schedules follow-ups, starts timers, drafts emails, answers "who owes me money?" and drafts invoices from unbilled time.
  - Streams its steps live, shows a live **plan** for multi-step requests, and asks before anything destructive (delete, bulk change).
  - **Long-term memory** of your preferences and client facts, viewable and editable in Settings.
  - **Run details** under every answer (model, latency, time to first token, tokens, tool timings, retrieval cache, guardrails), thumbs up/down feedback, auto-generated chat titles, and a usage report in Settings.
  - Answers from your own data with numbered citations (advanced RAG, see below).
  - Prospect insights, daily briefing, AI task breakdown, email drafts, and **proposals grounded in your own past proposals, rate card and case studies** (priced items totalled in code, cited sources, warnings when pricing drifts from the deal value or your rates).
  - Pipeline questions ("which deals are going cold?", "what's my forecast?"), duplicate clean-up (merges only after you confirm) and template rendering.
- **Polish:** dark and light themes, command palette (Ctrl+K), keyboard shortcuts (`?`), animations that respect reduced-motion, mobile layout.

The app works fully with **no AI key**: the copilot and the other features that call a language model (briefing, insights, task breakdown, email and proposal drafts) are hidden, while knowledge-base search (the Retrieval playground), the copilot's memories and the usage report keep working, because retrieval runs locally.

## AI architecture in one paragraph

The FastAPI service runs a provider-agnostic **tool-use agent loop** (Claude via the official SDK, Groq and Gemini over REST, with automatic fallback to the next provider; 53 tools, steps that delete, merge or bulk-change records wait for the user's confirmation). Tools call the NestJS API with the end user's JWT, so the agent can only touch that user's data. Retrieval is **agentic RAG**: a rule-based router decides before the first model turn whether to **pre-retrieve** context, and the agent can still call `search_knowledge` itself and search again. Queries get **self-querying** metadata filters (dates, source types, prospects), then **multi-query rewriting** and **HyDE** from a model (rule-based synonym expansion without a key). Search is **hybrid BM25 (SQLite FTS5) + dense embeddings** (Gemini or Voyage, or a local feature-hashing embedder without a key) fused with **Reciprocal Rank Fusion**, then **LLM listwise reranking** (a heuristic reranker without a key), a score threshold that **abstains** when nothing matches well, **MMR** diversification and **small-to-big** context assembly with **contextual chunk headers**. The index syncs incrementally (watermark, content hashes and tombstones), is isolated per user, and answers carry `[n]` citations that are checked while they stream. Around the loop: per-user long-term memory ranked into the prompt, a live plan for multi-step requests (`update_plan`), dynamic tool selection (BM25 over tool descriptions, ~18 of 53 tools offered per turn), prompt-injection guardrails (scan, defang and fence untrusted text; write tools may only target ids seen in the run), a retrieval cache with near-duplicate matching, and per-run telemetry. Offline evals report Recall@k, MRR and nDCG for retrieval and tool-selection recall for the agent. Full write-up: [ai-service/README.md](ai-service/README.md#ai-architecture--rag).

## Production readiness

- **Security:** helmet headers and `Cache-Control: no-store` on the API, a strict Content-Security-Policy baked into the built `index.html` (inline script allowed only by hash), per-IP and per-login rate limits plus a per-account limit on AI and knowledge-search routes (`AI_RATE_LIMIT`, `429` with `Retry-After`), request-size limits on both services, bcrypt passwords, JWTs that are revoked on password change, an internal shared key between the API and the AI service, and per-user isolation of data and the RAG index.
- **Performance:** composite SQLite indexes on the hot filters (`userId` with status, due and close dates), lazy-loaded routes with vendor chunks (no chunk over 600 kB), long lists rendered progressively.
- **Accessibility:** skip link, focus-trapped dialogs, labelled controls (every route is audited for unnamed buttons, links, fields and images, and a single `<h1>`, in the test suite), page changes announced to screen readers, reduced-motion support.
- **CI:** [GitHub Actions](.github/workflows/ci.yml) runs the backend (type-check, unit, e2e, build) and the frontend (oxlint, tests, build) on Ubuntu and Windows, and the AI service tests and evals on Python 3.11 and 3.13. No secrets needed.

## Run it with Docker (optional)

```bash
cp .env.example .env      # set JWT_SECRET and AI_SERVICE_KEY; AI keys are optional
docker compose up --build # → http://localhost:8080
```

nginx serves the built app with security headers and proxies `/api` (including the copilot's event stream) to the API; SQLite files live in the `api-data` and `ai-data` volumes.

## Run it on Windows

Needs **Node.js 22+** and **Python 3.11+** (`py --version`).

```powershell
git clone https://github.com/shreyashs428/freelance-pilot.git
cd freelance-pilot
powershell -ExecutionPolicy Bypass -File scripts\setup.ps1   # installs everything, creates .env files
```

Then, optionally, edit the two `.env` files (the defaults run as they are on your own machine):

1. `backend\.env` and `ai-service\.env`: to protect the AI service, set the **same** random string as `AI_SERVICE_KEY` in both (never in only one of them), and set `JWT_SECRET` in `backend\.env` (an insecure built-in secret is used in development otherwise).
2. `ai-service\.env`: add any AI key you have (`ANTHROPIC_API_KEY`, `GROQ_API_KEY` or `GEMINI_API_KEY`). Leave them empty to run without AI.

Start everything:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\dev.ps1
```

Open http://localhost:5173 and press **Try the demo** for an account filled with sample data.

<details><summary>Manual steps (three terminals)</summary>

```powershell
# 1) AI service (the venv's python is called directly: Activate.ps1 is blocked by the default execution policy)
cd ai-service; py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt; copy .env.example .env
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000

# 2) Backend
cd backend; npm install; copy .env.example .env; npm run start:dev

# 3) Frontend
cd frontend; npm install; npm run dev
```
</details>

## Run it on macOS / Linux

Needs **Node.js 22+** and **Python 3.11+** (`python3 --version`; use e.g. `python3.12` below if your default is older).

```bash
(cd ai-service && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt && cp .env.example .env)
(cd backend && npm install && cp .env.example .env)
(cd frontend && npm install)
./scripts/dev.sh
```

## Tests

```powershell
cd backend;    npm test; npm run test:e2e
cd frontend;   npm test; npm run build; npx oxlint
cd ai-service; .\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt; .\.venv\Scripts\pytest -q
cd ai-service; .\.venv\Scripts\python.exe -m app.rag.eval        # retrieval quality report
cd ai-service; .\.venv\Scripts\python.exe -m app.evals           # agent tool-selection / planning report
```

## Docs

- [docs/API_CONTRACT.md](docs/API_CONTRACT.md): every route, entity and streaming event shared by the three services.
- [docs/IMPROVEMENT_LOG.md](docs/IMPROVEMENT_LOG.md): what each improvement and bug-fix round found and changed.
- Swagger UI at http://localhost:3000/api/docs while the backend runs.
