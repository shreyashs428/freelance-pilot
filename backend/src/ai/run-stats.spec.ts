import { aggregateUsage, sanitizeRun } from './run-stats';
import { cleanTitle } from './chat.service';
import { normalizeMemory, secretKind } from './memory.service';

describe('sanitizeRun', () => {
  it('keeps known fields, bounds numbers and defaults the rest', () => {
    const run = sanitizeRun({
      provider: 'claude',
      model: 'claude-opus-5-5',
      steps: 3,
      inputTokens: 1200.4,
      outputTokens: -5,
      latencyMs: 'nope',
      firstTokenMs: 420,
      tools: [{ id: 'a', name: 'list_tasks', ok: true, ms: 33 }, { name: 'get_task', ok: false, ms: 12 }],
      retrieval: { searches: 1, cacheHits: 1, ms: 40 },
      guardrails: { flagged: 1, blocked: 0, signals: ['override', 42] },
      extra: 'dropped',
      outcome: 'weird',
    });
    expect(run).toEqual({
      provider: 'claude',
      model: 'claude-opus-5-5',
      steps: 3,
      inputTokens: 1200,
      outputTokens: 0,
      cacheReadTokens: 0,
      latencyMs: 0,
      firstTokenMs: 420,
      toolsOffered: null,
      toolSelection: null,
      tools: [
        { id: 'a', name: 'list_tasks', ok: true, ms: 33 },
        { id: '', name: 'get_task', ok: false, ms: 12 },
      ],
      retrieval: { searches: 1, cacheHits: 1, ms: 40 },
      guardrails: { flagged: 1, blocked: 0, signals: ['override'] },
      memory: { used: 0, saved: 0 },
      plan: false,
      outcome: 'ok',
    });
  });
});

describe('aggregateUsage', () => {
  const run = (over: Record<string, unknown>) => sanitizeRun({ provider: 'claude', steps: 2, inputTokens: 100, outputTokens: 20, latencyMs: 1000, ...over });
  it('sums tokens, computes latency percentiles, tools, feedback and fills every day', () => {
    const report = aggregateUsage(
      [
        { conversationId: 'c1', createdAt: 'x', day: '2026-12-15', run: run({ tools: [{ name: 'list_tasks', ms: 10 }], firstTokenMs: 300 }), feedback: 'up' },
        { conversationId: 'c1', createdAt: 'x', day: '2026-12-16', run: run({ latencyMs: 3000, tools: [{ name: 'list_tasks', ms: 30, ok: false }], retrieval: { searches: 2, cacheHits: 1 } }), feedback: 'down' },
        { conversationId: 'c2', createdAt: 'x', day: '2026-12-16', run: run({ provider: 'groq', latencyMs: 2000, outcome: 'error' }), feedback: null },
      ],
      ['2026-12-14', '2026-12-15', '2026-12-16'],
      '2026-12-14T00:00:00.000Z',
    );
    expect(report).toMatchObject({
      days: 3,
      runs: 3,
      conversations: 2,
      inputTokens: 300,
      outputTokens: 60,
      avgLatencyMs: 2000,
      p95LatencyMs: 3000,
      avgFirstTokenMs: 300,
      avgSteps: 2,
      errorRate: 33,
      toolCalls: 2,
      toolErrors: 1,
      feedback: { up: 1, down: 1 },
      retrieval: { searches: 2, cacheHits: 1, cacheHitRate: 50 },
    });
    expect(report.byProvider).toEqual([
      { provider: 'claude', runs: 2, inputTokens: 200, outputTokens: 40, avgLatencyMs: 2000 },
      { provider: 'groq', runs: 1, inputTokens: 100, outputTokens: 20, avgLatencyMs: 2000 },
    ]);
    expect(report.topTools).toEqual([{ name: 'list_tasks', calls: 2, errors: 1, avgMs: 20 }]);
    expect(report.byDay).toEqual([
      { date: '2026-12-14', runs: 0, tokens: 0 },
      { date: '2026-12-15', runs: 1, tokens: 120 },
      { date: '2026-12-16', runs: 2, tokens: 240 },
    ]);
  });

  it('handles an empty window', () => {
    const report = aggregateUsage([], ['2026-12-16'], 'x');
    expect(report).toMatchObject({ runs: 0, avgLatencyMs: 0, p95LatencyMs: 0, avgFirstTokenMs: null, errorRate: 0 });
  });
});

describe('cleanTitle', () => {
  it('strips quotes, markdown and trailing punctuation', () => {
    expect(cleanTitle('"**Acme invoice follow-up.**"\n')).toBe('Acme invoice follow-up');
    expect(cleanTitle('  ')).toBeNull();
    expect(cleanTitle(42)).toBeNull();
    expect(cleanTitle('x'.repeat(120))).toHaveLength(80);
  });
});

describe('memory helpers', () => {
  it('normalises for duplicate detection', () => {
    expect(normalizeMemory('  I invoice on the 1st.  ')).toBe(normalizeMemory('i INVOICE on the 1st'));
  });

  it('detects credentials and card numbers but not ordinary facts', () => {
    expect(secretKind('My password is hunter2')).toBe('a password or key');
    expect(secretKind('use key sk-live-abcdefghijklmnop1234')).toBe('an API key');
    expect(secretKind('card 4242 4242 4242 4242')).toBe('a card number');
    expect(secretKind('My rate for Acme is 95 USD/h and I invoice on the 1st')).toBeNull();
    expect(secretKind('Order 1234567890123')).toBeNull(); // not Luhn-valid
  });
});
