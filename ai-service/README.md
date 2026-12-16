# FreelancePilot — AI service

FastAPI service that powers the FreelancePilot copilot: an agent loop with 31 tools that act on the
user's data through the NestJS backend, an advanced RAG pipeline over the user's documents, notes and
CRM history (hybrid BM25 + dense retrieval, RRF, reranking, MMR, grounded citations), plus four
structured AI features (prospect insights, daily briefing, task breakdown, email drafts) that are
grounded in the same knowledge base. Only the backend calls this service; the frontend never does.

- Multi-provider with automatic fallback: **Claude** (official `anthropic` SDK) → **Groq** → **Gemini**.
- Works with no keys at all: `/health` reports `aiEnabled: false`, the model routes answer `503 AI_DISABLED` and the app hides the features that call a model; knowledge-base search (`/v1/rag/*`) keeps working with local embeddings and a heuristic reranker.
- Streams Server-Sent Events in the exact shape of `docs/API_CONTRACT.md`.

## Quick start — Windows (PowerShell)

```powershell
cd ai-service
py -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env
# edit .env: add at least one of ANTHROPIC_API_KEY / GROQ_API_KEY / GEMINI_API_KEY,
# and set AI_SERVICE_KEY to the same value as in backend\.env
uvicorn app.main:app --reload --port 8000
```

If PowerShell refuses to run the activation script, run
`Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once, then try again.

## Quick start — macOS / Linux

```bash
cd ai-service
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env        # then edit it
uvicorn app.main:app --reload --port 8000
```

Check it: `curl http://localhost:8000/health`
→ `{"status":"ok","aiEnabled":true,"providers":["claude","groq"],"primary":"claude"}`

## Tests

```bash
pip install -r requirements-dev.txt
pytest -q
```

No network is used: the backend is mocked with `respx`, Claude runs through the real SDK on a mock
transport, and Groq/Gemini streams are replayed from fixtures.

## Configuration

All settings come from environment variables or `.env` (see `.env.example` for every option).

| Variable | Default | Purpose |
|---|---|---|
| `ANTHROPIC_API_KEY` / `CLAUDE_MODEL` | – / `claude-opus-5-5` | Claude provider |
| `CLAUDE_SERVER_FALLBACK` | `true` | On a policy refusal, the Claude API retries server-side on a fallback model (beta `server-side-fallback-2026-07-01`, `fallbacks: "default"`) |
| `GROQ_API_KEY` / `GROQ_MODEL` | – / `openai/gpt-oss-120b` | Groq provider |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | – / `gemini-3.5-flash` | Gemini provider |
| `AI_PROVIDER` | `auto` | `auto` = claude > groq > gemini; a named provider goes first, others stay as fallbacks |
| `AI_SERVICE_KEY` | – | Shared secret checked on `X-Internal-Key` (empty allowed only with `APP_ENV=development`) |
| `BACKEND_URL` | `http://localhost:3000/api` | Backend the tools call with the user's JWT |
| `AGENT_MAX_STEPS` | `8` | Max model turns per chat request |
| `TOOL_TIMEOUT_SECONDS` | `15` | Per-tool timeout |
| `REQUEST_TIMEOUT_SECONDS` | `300` | Overall chat request deadline |
| `MAX_REQUEST_BYTES` | `2000000` | Larger request bodies get `413 PAYLOAD_TOO_LARGE` |
| `HEARTBEAT_SECONDS` | `15` | SSE `: ping` comment interval |
| `RAG_ENABLED` | `true` | Knowledge base on/off (`/v1/rag/*` answer 503 `RAG_DISABLED` when off) |
| `EMBEDDINGS_PROVIDER` | `auto` | `auto` = Gemini if `GEMINI_API_KEY`, else Voyage if `VOYAGE_API_KEY`, else `local`; or `gemini` / `voyage` / `local` |
| `GEMINI_EMBEDDING_MODEL` / `EMBEDDING_DIMENSIONS` | `gemini-embedding-001` / `768` | Gemini embedder |
| `VOYAGE_API_KEY` / `VOYAGE_MODEL` | – / `voyage-3.5` | Voyage embedder |
| `RAG_DB_PATH` | `./data/rag.sqlite` | SQLite index (WAL); the directory is created and git-ignored |
| `RAG_TOP_K` | `6` | Passages per search |
| `RAG_QUERY_EXPANSION` | `true` | LLM multi-query + HyDE (rule-based synonym expansion without an LLM) |
| `RAG_RERANK` | `auto` | `auto` = LLM listwise when a provider is up, else heuristic; `llm` / `heuristic` / `off` |
| `RAG_RECENCY_HALF_LIFE_DAYS` | `90` | Recency decay in the reranker |
| `RAG_MIN_SCORE` | `0.3` | "No good match" threshold (the agent then says the knowledge base doesn't cover it) |
| `RAG_CONTEXT_TOKENS` / `RAG_CHUNK_TOKENS` | `2400` / `350` | Context budget / chunk target (≈15 % overlap) |
| `RAG_SYNC_THROTTLE_SECONDS` | `20` | Minimum gap between lazy syncs of one user |
| `RAG_PRERETRIEVAL_TIMEOUT_SECONDS` | `12` | Budget for adaptive pre-retrieval before the first model turn |

## Endpoints

| Route | Auth | Description |
|---|---|---|
| `GET /health` | none | `{status, aiEnabled, providers, primary, rag: {enabled, ready, embedder, lexical}}` |
| `POST /v1/agent/chat` | `X-Internal-Key` | Agent conversation, SSE stream |
| `POST /v1/insights/prospect` | `X-Internal-Key` | `{summary, score, nextSteps, risks, emailDraft?}` |
| `POST /v1/briefing` | `X-Internal-Key` | `{greeting, summary, focus[], warnings[]}` |
| `POST /v1/tasks/breakdown` | `X-Internal-Key` | `{subtasks[], created[]}` (`create: true` writes them as subtasks) |
| `POST /v1/draft-email` | `X-Internal-Key` | `{subject, body}` |
| `POST /v1/rag/search` | `X-Internal-Key` | `{query, rewrittenQueries, results: RetrievedChunk[], timingsMs, noMatch, analysis, reranker, degraded?}` |
| `POST /v1/rag/sync` | `X-Internal-Key` | Debounced background sync → `202 {status: scheduled\|coalesced}`; `wait: true` syncs inline and returns the report |
| `POST /v1/rag/reindex` | `X-Internal-Key` | Full rebuild of the caller's index → report + stats |
| `POST /v1/rag/stats` / `GET /v1/rag/stats` | `X-Internal-Key` (+ `X-User-Token` for GET) | `{documents, chunks, vectors, bySourceType, embedder, lastSyncedAt, …}` |

The `/v1/rag/*` routes work with `aiEnabled: false`: retrieval is not an LLM feature.

Errors use `{"detail": {"error": CODE, "message": text}}`: `UNAUTHORIZED` (401), `AI_DISABLED` / `RAG_DISABLED` (503),
`SESSION_EXPIRED` (401), `NOT_FOUND` (404), `BACKEND_REJECTED` (4xx), `BACKEND_ERROR` / `AI_FAILED` (502).

## How the agent works

0. **Adaptive pre-retrieval** — a cheap router decides whether the question needs the knowledge base
   ("what did I promise Acme?") or only CRM tools ("create a task"). If it does, `search_knowledge` runs
   before the first model turn (shown to the UI as a normal `tool_call` / `tool_result` / `sources`
   sequence) and the numbered passages are injected into the system prompt. See *AI architecture & RAG*.
1. **Prompt** — a system prompt with the user's name, local date/time (their timezone), currency, hourly
   rate and the page/record they are looking at (fetched so "this prospect" resolves).
2. **Loop** (up to `AGENT_MAX_STEPS` turns) — the model streams text (`text` events) and calls tools.
   Each batch gets one `status` line, then `tool_call` events; independent calls run concurrently and
   each `tool_result` is emitted as soon as it finishes. Results go back to the model as compact JSON
   (noisy fields stripped, lists capped at 25 with a "truncated" note).
3. **Confirmation** — `delete_task`, `delete_prospect`, `delete_project` and `bulk_update_tasks` are never
   run directly. The agent fetches the record name and emits `confirm` ("Delete task “Draft proposal”?"),
   then the stream ends. The backend sends the decision back (`actionDecision` + `pendingAction`): if
   approved the tool runs and the model writes a one-line wrap-up; if rejected the agent acknowledges.
4. **Fallback** — if a provider fails before it has streamed any text (auth, 429, 5xx, timeout,
   refusal), a `status` "Switching to Groq…" and a new `start` event are emitted and the turn is retried on
   the next provider, which is kept for the rest of the request. A failure after text has streamed emits
   `error`. Every stream ends with `done`.
5. **Safety** — tool input is validated against its JSON schema before any backend call; backend errors
   become `ok: false` results the model can react to; a backend 401 ends the run with "session expired";
   keys and user tokens never appear in events or logs.

## AI architecture & RAG

The copilot is an **agentic RAG** system: retrieval is one of the agent's tools *and* a step the
agent takes on its own before the first model turn, so answers about history, notes and documents are
grounded and cited, while live numbers and stages still come from the CRM tools.

```mermaid
flowchart LR
  subgraph Ingestion["Ingestion (per user, incremental)"]
    B[(Backend<br/>GET /knowledge/corpus?since=)] --> S[sync: watermark +<br/>sha256 content hash +<br/>deletedIds tombstones]
    S --> C[structure-aware chunker<br/>+ contextual headers]
    C --> E[embedder<br/>Gemini · Voyage · local hashing]
    C --> F[(SQLite FTS5<br/>BM25)]
    E --> V[(float32 vectors<br/>SQLite blobs)]
  end
  subgraph Query["Query time"]
    Q[question] --> R{adaptive<br/>router}
    R -- needs knowledge --> U[query understanding<br/>self-query filters · dates · entities]
    R -- CRM only --> A
    U --> X[multi-query + HyDE<br/>or synonym expansion]
    X --> L[BM25 top-N per variant]
    X --> D[dense top-N per variant]
    L --> RRF[weighted RRF k=60]
    D --> RRF
    RRF --> RR[LLM listwise rerank<br/>or heuristic rerank]
    RR --> G{abstain gate}
    G --> M[MMR λ=0.7 +<br/>≤2 chunks / entity]
    M --> K[small-to-big assembly<br/>token budget · refs n]
    K --> A[agent loop<br/>tools + search_knowledge]
    A --> CG[streaming citation<br/>post-check]
    CG --> UI[SSE: text · sources · status]
  end
  F -.-> L
  V -.-> D
```

### Techniques, and why each is there

**Agent level**

- **Agentic tool-use loop** — the model plans, calls tools (31, incl. `search_knowledge`) in parallel,
  observes results and iterates; retrieval is just another tool, so the model can refine the query and
  search again (**iterative / multi-hop retrieval**, e.g. find the prospect, then their proposal).
- **Adaptive retrieval routing** (`rag/router.py`) — a zero-cost scored classifier (question cues like
  "what did I promise", "summarise the call", rate/terms/policy words vs. imperative CRM verbs, live-state
  questions and small talk) decides whether to retrieve *before* the first turn. Retrieving up front
  grounds models that under-use tools; skipping it keeps "create a task" fast and free of noise.
- **Conversational query condensation** — a follow-up ("and what about their budget?") is merged with
  the previous user turn before routing/retrieval, so pronouns don't break retrieval.
- **Grounded generation** — system-prompt rules: cite every fact taken from passages with `[n]`, never
  cite what wasn't retrieved, say plainly when the knowledge base doesn't cover something, and prefer live
  CRM tools for current state (stages, amounts, due dates) and RAG for history, notes and documents.
- **Stable citations across searches** (`rag/citations.py` `RefRegistry`) — refs keep counting across
  pre-retrieval and later tool calls in one answer; a chunk seen twice keeps its first number. Each
  `sources` event carries only the new refs.
- **Citation post-check** (`CitationGuard`) — a streaming filter holds back at most a few characters
  around `[` and drops any `[n]` that doesn't match an emitted source, without breaking the stream;
  it leaves code, Markdown links and `- [ ]` checkboxes alone. Removed refs are reported in a final
  `status` event as `invalidCitations`.
- **RAG in the features** — prospect insights and email drafts pull this prospect's proposals, call notes
  and the freelancer's templates; the daily briefing pulls recent meeting notes. Best effort with a short
  timeout: if the index is unavailable the feature still runs.

**Ingestion**

- **Strict tenant isolation** — the user id is resolved from the user's own token (`/auth/me`, cached by
  token fingerprint), the corpus's `userId` must match it (else 502), and every SQL query (FTS and
  vectors) filters on `user_id`.
- **Incremental, hash-based indexing** — `since` watermark (the backend's `generatedAt`, so no clock
  skew) + sha256 of the normalised content: unchanged items are never re-chunked or re-embedded;
  `deletedIds` tombstones are applied; a full sync reconciles away anything the backend no longer returns.
  Per-user `asyncio.Lock`, 20 s throttle, debounced background sync, lazy sync before retrieval (a backend
  outage serves the last good index and flags `stale_index`).
- **Structure-aware recursive chunking** — Markdown headings → paragraphs → sentences (word split only
  for a monster sentence), ~350 tokens with ~15 % sentence-level overlap, never cutting mid-sentence,
  code fences kept whole, small sections merged. Activities and tasks are a single chunk.
- **Contextual chunk headers** — the indexed/embedded text is prefixed with
  `[Document: Acme proposal | proposal | Prospect: Jane Doe (Acme Corp)]` + the heading path, so a chunk
  that says "the deposit is 30 %" is still findable by "Acme deposit". The raw text is kept for display.
- **Pluggable embeddings with a recorded embedder id** — Gemini `gemini-embedding-001`
  (`RETRIEVAL_DOCUMENT` / `RETRIEVAL_QUERY`, 768-d, L2-normalised) or Voyage `voyage-3.5`
  (`input_type` document/query), batched, retried with jittered backoff on 408/429/5xx, concurrency-capped,
  behind a circuit breaker. Each user index stores the embedder id: changing it triggers a re-embed;
  if the new one fails, the old vectors keep serving.
- **Local feature-hashing embedder** (no key, deterministic) — word unigrams + bigrams + char 3–5-grams,
  sublinear TF × IDF learnt from the user's own corpus (refit when it drifts > 25 %), signed hashing into
  1024 dims, L2-normalised. RAG therefore works with Groq only (no embeddings API) or no provider at all.
- **SQLite storage** — WAL mode, schema versioning with forward migrations, float32 vectors as
  `array('f')` blobs with an in-memory per-user cache invalidated by a write version, **FTS5** with
  `bm25()` (title weighted 2×, porter stemming), and a pure-Python BM25 fallback if FTS5 is missing.
  Dense search is exact brute-force cosine (fine for a freelancer's few thousand chunks; an ANN index
  would be the next step at larger scale).

**Retrieval**

- **Self-querying / metadata filters** (`rag/query.py`) — source types ("in my notes", "tasks"), stage,
  doc kind, and date ranges ("last week", "in March", "since 2026-10-01") resolved in the user's
  timezone, merged with explicit tool args. If a date filter empties the result, it is relaxed once and
  the response is flagged `date_filter_relaxed`.
- **Entity linking** — prospect/project names in the query (incl. the company in "Jane Doe (Acme Corp)")
  boost that entity's chunks.
- **Multi-query expansion + HyDE** — one cheap JSON LLM call returns 2–3 rewrites and a short
  hypothetical answer passage (embedded as a *document*, which is the point of HyDE). It runs concurrently
  with the original query's search, is skipped for short keyword queries, and without an LLM falls back
  to rule-based CRM synonym/acronym expansion (SOW ↔ statement of work, NDA ↔ confidentiality, …).
- **Hybrid search + weighted Reciprocal Rank Fusion** — BM25 top-40 and dense top-40 for every variant,
  fused with RRF (k = 60); the original query weighs 1.0, rewrites 0.6, HyDE 0.8 (dense only), synonyms
  0.5 (lexical only). RRF needs no score calibration between BM25 and cosine.
- **Reranking** — with an LLM, a **listwise rerank** of the top 20 (one JSON call grading each chunk
  0–3), blended 60/40 with the heuristic; otherwise a **heuristic reranker**: IDF-weighted query-term
  coverage (synonym-aware), phrase match, title match, recency decay with a configurable half-life,
  source-type/intent prior and entity boost.
- **Abstention ("no good match")** — the best hit must be *strong* (good term coverage or dense
  similarity well above the embedder's floor, or LLM grade ≥ 2) and score ≥ `RAG_MIN_SCORE`; weak tails
  below 60 % of the top score are cut. The agent then says the knowledge base doesn't cover it.
- **MMR diversification** — λ = 0.7 over the reranked pool, plus at most 2 chunks per entity, so six
  near-identical paragraphs of one proposal don't crowd out the call notes.
- **Small-to-big context assembly** — each selected chunk is expanded with its neighbouring chunks of the
  same document (overlap de-duplicated) within the `RAG_CONTEXT_TOKENS` budget, then numbered `[1]…[n]`.
- **Observability** — every result carries its score breakdown (`bm25`, `dense`, `rrf`, `heuristic`,
  `rerank`), the response has per-stage `timingsMs` (understand, expand, lexical, embed, dense, fuse,
  rerank, select, assemble, total) and `degraded` flags.

### Evaluation

`python -m app.rag.eval` indexes a synthetic freelancer corpus (`tests/rag_eval/`: 30 items across
documents, prospects, activities, tasks and projects) and runs 22 labelled queries (graded relevance)
plus 3 out-of-domain queries, with the local embedder and no network. Metrics are item-level
**Recall@5**, **MRR** and graded **nDCG@5**; the last column is how often the pipeline correctly returns
nothing for an out-of-domain question.

| Pipeline | Recall@5 | MRR | nDCG@5 | Abstain on out-of-domain |
|---|---:|---:|---:|---:|
| bm25 only | 0.920 | 0.927 | 0.853 | – |
| dense only (local) | 0.723 | 0.883 | 0.749 | – |
| hybrid (RRF) | 0.928 | 0.925 | 0.865 | – |
| hybrid + expansion | 0.928 | 0.925 | 0.865 | – |
| hybrid + expansion + rerank | 0.962 | 0.977 | 0.959 | 100% |

Offline there is no LLM, so "expansion" is the rule-based synonym expansion only; with a provider the
LLM rewrites/HyDE and listwise rerank are added on top. `tests/rag_eval/test_eval.py` fails the build
if the full pipeline stops beating each single retriever on Recall@5 and MRR.

## Project layout

```
app/
  main.py            FastAPI app, request models, SSE streaming with heartbeats
  config.py          Settings (pydantic-settings) and provider ordering
  security.py        X-Internal-Key check (constant-time), AI-enabled guard
  backend_client.py  Async httpx client for the backend (Bearer token, error mapping, retry)
  agent.py           Agent loop, confirmations, provider fallback
  features.py        Insights / briefing / breakdown / draft-email
  prompts.py         System prompts
  jsonutil.py        Robust JSON extraction from model text
  timeutil.py        Timezone-aware date helpers
  providers/         base (neutral format), claude, groq, gemini
  tools/             definitions (schemas + handlers), registry/executor, validation, compaction
  rag/               retrieval pipeline (see app/rag/__init__.py for the module map)
tests/               pytest suite (respx-mocked backend, no network)
  rag_eval/          labelled synthetic corpus + queries for the retrieval evaluation
```
