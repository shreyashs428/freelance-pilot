/**
 * Agent observability: sanitising the AI service's `run` event before it is stored with the
 * assistant message, and aggregating stored runs into the usage report (`GET /api/ai/usage`).
 * Pure functions (unit-tested); the service only loads rows.
 */

export interface ToolTiming {
  id: string;
  name: string;
  ok: boolean;
  ms: number;
}

export interface RunStats {
  provider: string | null;
  model: string | null;
  steps: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  latencyMs: number;
  firstTokenMs: number | null;
  toolsOffered: number | null;
  /** auto = a relevant subset of tools was offered, fallback = all tools (vague request). */
  toolSelection: 'auto' | 'fallback' | null;
  tools: ToolTiming[];
  retrieval: { searches: number; cacheHits: number; ms: number };
  guardrails: { flagged: number; blocked: number; signals: string[] };
  memory: { used: number; saved: number };
  plan: boolean;
  outcome: 'ok' | 'error' | 'confirm' | 'stopped';
}

const num = (v: unknown, max = 1e9): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.min(Math.round(n), max) : 0;
};
const str = (v: unknown, max = 80): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

const OUTCOMES = new Set(['ok', 'error', 'confirm', 'stopped']);

/** Keeps only known, bounded fields of a `run` event (the AI service is trusted, but stored data stays small and typed). */
export function sanitizeRun(ev: Record<string, unknown>): RunStats {
  const retrieval = obj(ev.retrieval);
  const guard = obj(ev.guardrails);
  const memory = obj(ev.memory);
  const tools = Array.isArray(ev.tools) ? ev.tools : [];
  return {
    provider: str(ev.provider, 40),
    model: str(ev.model, 120),
    steps: num(ev.steps, 100),
    inputTokens: num(ev.inputTokens),
    outputTokens: num(ev.outputTokens),
    cacheReadTokens: num(ev.cacheReadTokens),
    latencyMs: num(ev.latencyMs, 3_600_000),
    firstTokenMs: ev.firstTokenMs === null || ev.firstTokenMs === undefined ? null : num(ev.firstTokenMs, 3_600_000),
    toolsOffered: ev.toolsOffered === null || ev.toolsOffered === undefined ? null : num(ev.toolsOffered, 500),
    toolSelection: ev.toolSelection === 'auto' || ev.toolSelection === 'fallback' ? ev.toolSelection : null,
    tools: tools.slice(0, 60).map((t) => {
      const o = obj(t);
      return { id: str(o.id, 80) ?? '', name: str(o.name, 60) ?? 'unknown', ok: o.ok !== false, ms: num(o.ms, 3_600_000) };
    }),
    retrieval: { searches: num(retrieval.searches, 100), cacheHits: num(retrieval.cacheHits, 100), ms: num(retrieval.ms, 3_600_000) },
    guardrails: {
      flagged: num(guard.flagged, 1000),
      blocked: num(guard.blocked, 1000),
      signals: (Array.isArray(guard.signals) ? guard.signals : []).map((s) => str(s, 40)).filter((s): s is string => !!s).slice(0, 10),
    },
    memory: { used: num(memory.used, 100), saved: num(memory.saved, 100) },
    plan: ev.plan === true,
    outcome: typeof ev.outcome === 'string' && OUTCOMES.has(ev.outcome) ? (ev.outcome as RunStats['outcome']) : 'ok',
  };
}

export interface UsageRow {
  conversationId: string;
  createdAt: string;
  day: string; // YYYY-MM-DD in the user's timezone
  run: RunStats;
  feedback: 'up' | 'down' | null;
}

export interface UsageReport {
  days: number;
  from: string;
  runs: number;
  conversations: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  avgFirstTokenMs: number | null;
  avgSteps: number;
  errorRate: number; // 0-100
  toolCalls: number;
  toolErrors: number;
  feedback: { up: number; down: number };
  retrieval: { searches: number; cacheHits: number; cacheHitRate: number };
  guardrails: { flagged: number; blocked: number };
  memory: { used: number; saved: number };
  byProvider: { provider: string; runs: number; inputTokens: number; outputTokens: number; avgLatencyMs: number }[];
  topTools: { name: string; calls: number; errors: number; avgMs: number }[];
  byDay: { date: string; runs: number; tokens: number }[];
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : 0);

/** Aggregates stored runs. `dayKeys` is the window (oldest first) so the chart has every day. */
export function aggregateUsage(rows: UsageRow[], dayKeys: string[], from: string): UsageReport {
  const latencies = rows.map((r) => r.run.latencyMs).sort((a, b) => a - b);
  const ttft = rows.map((r) => r.run.firstTokenMs).filter((v): v is number => v !== null);
  const providers = new Map<string, { runs: number; inputTokens: number; outputTokens: number; lat: number[] }>();
  const tools = new Map<string, { calls: number; errors: number; ms: number[] }>();
  const byDay = new Map(dayKeys.map((d) => [d, { runs: 0, tokens: 0 }]));
  let toolCalls = 0;
  let toolErrors = 0;
  let searches = 0;
  let cacheHits = 0;
  for (const { run, day } of rows) {
    const key = run.provider ?? 'unknown';
    const p = providers.get(key) ?? { runs: 0, inputTokens: 0, outputTokens: 0, lat: [] };
    p.runs += 1;
    p.inputTokens += run.inputTokens;
    p.outputTokens += run.outputTokens;
    p.lat.push(run.latencyMs);
    providers.set(key, p);
    for (const t of run.tools) {
      toolCalls += 1;
      if (!t.ok) toolErrors += 1;
      const s = tools.get(t.name) ?? { calls: 0, errors: 0, ms: [] };
      s.calls += 1;
      if (!t.ok) s.errors += 1;
      s.ms.push(t.ms);
      tools.set(t.name, s);
    }
    searches += run.retrieval.searches;
    cacheHits += run.retrieval.cacheHits;
    const d = byDay.get(day);
    if (d) {
      d.runs += 1;
      d.tokens += run.inputTokens + run.outputTokens;
    }
  }
  const sum = (f: (r: UsageRow) => number) => rows.reduce((n, r) => n + f(r), 0);
  return {
    days: dayKeys.length,
    from,
    runs: rows.length,
    conversations: new Set(rows.map((r) => r.conversationId)).size,
    inputTokens: sum((r) => r.run.inputTokens),
    outputTokens: sum((r) => r.run.outputTokens),
    cacheReadTokens: sum((r) => r.run.cacheReadTokens),
    avgLatencyMs: avg(latencies),
    p95LatencyMs: percentile(latencies, 95),
    avgFirstTokenMs: ttft.length ? avg(ttft) : null,
    avgSteps: rows.length ? Math.round((sum((r) => r.run.steps) / rows.length) * 10) / 10 : 0,
    errorRate: rows.length ? Math.round((rows.filter((r) => r.run.outcome === 'error').length / rows.length) * 100) : 0,
    toolCalls,
    toolErrors,
    feedback: { up: rows.filter((r) => r.feedback === 'up').length, down: rows.filter((r) => r.feedback === 'down').length },
    retrieval: { searches, cacheHits, cacheHitRate: searches ? Math.round((cacheHits / searches) * 100) : 0 },
    guardrails: { flagged: sum((r) => r.run.guardrails.flagged), blocked: sum((r) => r.run.guardrails.blocked) },
    memory: { used: sum((r) => r.run.memory.used), saved: sum((r) => r.run.memory.saved) },
    byProvider: [...providers.entries()]
      .map(([provider, p]) => ({ provider, runs: p.runs, inputTokens: p.inputTokens, outputTokens: p.outputTokens, avgLatencyMs: avg(p.lat) }))
      .sort((a, b) => b.runs - a.runs),
    topTools: [...tools.entries()]
      .map(([name, t]) => ({ name, calls: t.calls, errors: t.errors, avgMs: avg(t.ms) }))
      .sort((a, b) => b.calls - a.calls || a.name.localeCompare(b.name))
      .slice(0, 8),
    byDay: dayKeys.map((date) => ({ date, ...(byDay.get(date) ?? { runs: 0, tokens: 0 }) })),
  };
}
