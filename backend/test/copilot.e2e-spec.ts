import { App, bearer, createApp, FakeAiService, http, registerUser, sleep, sseEvents, TestUser } from './helpers';

const frame = (e: object) => `data: ${JSON.stringify(e)}\n\n`;

const RUN = {
  type: 'run',
  provider: 'claude',
  model: 'fake-model',
  steps: 2,
  inputTokens: 1500,
  outputTokens: 220,
  cacheReadTokens: 900,
  latencyMs: 2400,
  firstTokenMs: 640,
  toolsOffered: 18,
  tools: [{ id: 'c1', name: 'list_tasks', ok: true, ms: 35 }],
  retrieval: { searches: 1, cacheHits: 0, ms: 80 },
  guardrails: { flagged: 1, blocked: 0, signals: ['override'] },
  memory: { used: 3, saved: 1 },
  plan: true,
  outcome: 'ok',
  junk: 'x'.repeat(50),
};

describe('Copilot memory, observability, titles and next actions (e2e)', () => {
  let app: App;
  let fake: FakeAiService;
  let u: TestUser;
  const api = () => http(app);

  beforeAll(async () => {
    fake = await new FakeAiService().start();
    fake.json('GET /health', 200, { status: 'ok', aiEnabled: true, providers: ['claude'], primary: 'claude' });
    fake.json('POST /v1/rag/sync', 202, { status: 'scheduled' });
    fake.on('POST /v1/agent/chat', async (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      for (const e of [
        { type: 'start', provider: 'claude', model: 'fake-model' },
        { type: 'plan', steps: [{ id: 's1', title: 'Check tasks', status: 'done' }, { id: 's2', title: 'Summarise', status: 'in_progress' }] },
        { type: 'text', delta: 'Here is your plan.' },
        { type: 'title', title: '"Weekly planning."' },
        RUN,
        { type: 'done' },
      ]) {
        res.write(frame(e));
        await sleep(2);
      }
      res.end();
    });
    app = await createApp({ AI_SERVICE_URL: fake.url, AI_STATUS_CACHE_MS: '0' });
    u = await registerUser(app, { timezone: 'Europe/Berlin' });
  });

  afterAll(async () => {
    await app.close();
    await fake.stop();
    process.env.AI_STATUS_CACHE_MS = '';
  });

  describe('memories', () => {
    let id: string;

    it('creates, dedupes, lists pinned first, filters and updates', async () => {
      const a = await api().post('/api/ai/memories').set(bearer(u.token)).send({ content: 'I invoice on the 1st.', category: 'preference' }).expect(201);
      expect(a.body).toMatchObject({ content: 'I invoice on the 1st.', category: 'preference', source: 'user', pinned: false, created: true });
      id = a.body.id;
      const again = await api().post('/api/ai/memories').set(bearer(u.token)).send({ content: '  i invoice on THE 1st ', source: 'agent' }).expect(200);
      expect(again.body).toMatchObject({ id, created: false });
      await api().post('/api/ai/memories').set(bearer(u.token)).send({ content: 'Keep emails short', category: 'style', pinned: true }).expect(201);
      const list = await api().get('/api/ai/memories').set(bearer(u.token)).expect(200);
      expect(list.body.map((m: { content: string }) => m.content)).toEqual(['Keep emails short', 'I invoice on the 1st.']);
      expect((await api().get('/api/ai/memories?q=INVOICE').set(bearer(u.token)).expect(200)).body).toHaveLength(1);
      expect((await api().get('/api/ai/memories?category=style').set(bearer(u.token)).expect(200)).body).toHaveLength(1);
      const upd = await api().patch(`/api/ai/memories/${id}`).set(bearer(u.token)).send({ content: 'I invoice on the 1st and 15th', pinned: true }).expect(200);
      expect(upd.body).toMatchObject({ content: 'I invoice on the 1st and 15th', pinned: true });
      await api().patch(`/api/ai/memories/${id}`).set(bearer(u.token)).send({ content: 'keep emails short.' }).expect(400);
    });

    it('rejects secrets and invalid input', async () => {
      const res = await api().post('/api/ai/memories').set(bearer(u.token)).send({ content: 'My password is hunter2' }).expect(400);
      expect(res.body.message).toMatch(/can't store a password/);
      await api().post('/api/ai/memories').set(bearer(u.token)).send({ content: 'Card 4242 4242 4242 4242' }).expect(400);
      await api().post('/api/ai/memories').set(bearer(u.token)).send({ content: 'hi' }).expect(400);
      await api().post('/api/ai/memories').set(bearer(u.token)).send({ content: 'valid text', category: 'nope' }).expect(400);
    });

    it('is private to each user', async () => {
      const other = await registerUser(app);
      expect((await api().get('/api/ai/memories').set(bearer(other.token)).expect(200)).body).toEqual([]);
      await api().patch(`/api/ai/memories/${id}`).set(bearer(other.token)).send({ pinned: false }).expect(404);
      await api().delete(`/api/ai/memories/${id}`).set(bearer(other.token)).expect(404);
    });

    it('deletes one and clears all', async () => {
      await api().delete(`/api/ai/memories/${id}`).set(bearer(u.token)).expect(200);
      expect((await api().delete('/api/ai/memories').set(bearer(u.token)).expect(200)).body).toEqual({ ok: true, deleted: 1 });
      expect((await api().get('/api/ai/memories').set(bearer(u.token)).expect(200)).body).toEqual([]);
    });
  });

  describe('chat runs, titles, feedback and usage', () => {
    let conversationId: string;
    let messageId: string;

    it('announces the assistant message id and stores run stats, plan and the generated title', async () => {
      const res = await api().post('/api/ai/chat').set(bearer(u.token)).send({ message: 'plan my week please' }).expect(200);
      const events = sseEvents(res.text);
      expect(events.map((e) => e.type)).toEqual(['conversation', 'start', 'plan', 'text', 'title', 'run', 'done']);
      conversationId = events[0].conversationId;
      messageId = events[0].messageId;
      const detail = await api().get(`/api/ai/conversations/${conversationId}`).set(bearer(u.token)).expect(200);
      expect(detail.body).toMatchObject({ title: 'Weekly planning', titleSource: 'ai' });
      const assistant = detail.body.messages[1];
      expect(assistant.id).toBe(messageId);
      expect(assistant.events.map((e: { type: string }) => e.type)).toEqual(['start', 'plan']);
      expect(assistant.run).toMatchObject({ provider: 'claude', inputTokens: 1500, firstTokenMs: 640, plan: true, memory: { used: 3, saved: 1 } });
      expect(assistant.run.junk).toBeUndefined();
      expect(assistant.feedback).toBeNull();
    });

    it('never overwrites a title the user chose', async () => {
      const renamed = await api().patch(`/api/ai/conversations/${conversationId}`).set(bearer(u.token)).send({ title: '  My week  ' }).expect(200);
      expect(renamed.body).toMatchObject({ id: conversationId, title: 'My week', titleSource: 'user' });
      await api().post('/api/ai/chat').set(bearer(u.token)).send({ conversationId, message: 'and next week?' }).expect(200);
      const list = await api().get('/api/ai/conversations').set(bearer(u.token)).expect(200);
      expect(list.body.find((c: { id: string }) => c.id === conversationId).title).toBe('My week');
      await api().patch(`/api/ai/conversations/${conversationId}`).set(bearer(u.token)).send({ title: '   ' }).expect(400);
    });

    it('records feedback on assistant messages only', async () => {
      const up = await api().patch(`/api/ai/messages/${messageId}/feedback`).set(bearer(u.token)).send({ feedback: 'up' }).expect(200);
      expect(up.body).toMatchObject({ id: messageId, feedback: 'up' });
      await api().patch(`/api/ai/messages/${messageId}/feedback`).set(bearer(u.token)).send({ feedback: 'meh' }).expect(400);
      const detail = await api().get(`/api/ai/conversations/${conversationId}`).set(bearer(u.token)).expect(200);
      const userMsg = detail.body.messages[0];
      await api().patch(`/api/ai/messages/${userMsg.id}/feedback`).set(bearer(u.token)).send({ feedback: 'up' }).expect(404);
      const other = await registerUser(app);
      await api().patch(`/api/ai/messages/${messageId}/feedback`).set(bearer(other.token)).send({ feedback: 'down' }).expect(404);
    });

    it('aggregates usage over the window', async () => {
      const res = await api().get('/api/ai/usage?days=7').set(bearer(u.token)).expect(200);
      expect(res.body).toMatchObject({
        days: 7,
        runs: 2,
        conversations: 1,
        inputTokens: 3000,
        outputTokens: 440,
        cacheReadTokens: 1800,
        avgLatencyMs: 2400,
        avgFirstTokenMs: 640,
        toolCalls: 2,
        feedback: { up: 1, down: 0 },
        guardrails: { flagged: 2, blocked: 0 },
        memory: { used: 6, saved: 2 },
        byProvider: [{ provider: 'claude', runs: 2 }],
        topTools: [{ name: 'list_tasks', calls: 2, errors: 0, avgMs: 35 }],
      });
      expect(res.body.byDay).toHaveLength(7);
      expect(res.body.byDay[6].runs).toBe(2);
      await api().get('/api/ai/usage?days=0').set(bearer(u.token)).expect(400);
      const empty = await api().get('/api/ai/usage').set(bearer((await registerUser(app)).token)).expect(200);
      expect(empty.body).toMatchObject({ days: 30, runs: 0 });
    });
  });

  describe('next best actions', () => {
    it('is empty for a new user and ranked for the demo account', async () => {
      expect((await api().get('/api/dashboard/next-actions').set(bearer(u.token)).expect(200)).body).toEqual({ generatedAt: expect.any(String), items: [] });
      const demo = await api().post('/api/auth/demo').expect(200);
      const res = await api().get('/api/dashboard/next-actions?limit=6').set(bearer(demo.body.accessToken)).expect(200);
      const items = res.body.items as { kind: string; score: number; priority: string; prompt: string; href: string; entity: { id: string } | null }[];
      expect(items.length).toBeGreaterThan(2);
      expect(items.length).toBeLessThanOrEqual(6);
      expect(items.map((i) => i.score)).toEqual([...items.map((i) => i.score)].sort((a, b) => b - a));
      expect(items.map((i) => i.kind)).toContain('chase_invoice');
      for (const i of items) {
        expect(i.prompt.length).toBeGreaterThan(10);
        expect(i.href.startsWith('/')).toBe(true);
        expect(['high', 'medium', 'low']).toContain(i.priority);
      }
      await api().get('/api/dashboard/next-actions?limit=50').set(bearer(demo.body.accessToken)).expect(400);
      // the demo account ships with a few memories
      const mem = await api().get('/api/ai/memories').set(bearer(demo.body.accessToken)).expect(200);
      expect(mem.body.length).toBeGreaterThanOrEqual(5);
      expect(mem.body[0].pinned).toBe(true);
    });
  });
});
