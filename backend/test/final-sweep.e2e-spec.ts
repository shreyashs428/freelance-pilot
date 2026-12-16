import { DataSource } from 'typeorm';
import { AiClient } from '../src/ai/ai-client.service';
import { App, bearer, createApp, FakeAiService, http, registerUser, sleep, sseEvents, TestUser } from './helpers';

/** Round 15 (bug round 10): the final sweep. */
describe('Final sweep (e2e)', () => {
  describe('RAG corpus after a demo reset', () => {
    let app: App;
    beforeAll(async () => {
      app = await createApp({ ALLOW_DEMO: 'true' });
    });
    afterAll(async () => app.close());

    it('sends every re-seeded item to an index synced before the reset (the second "Try the demo" left the knowledge index empty)', async () => {
      const first = await http(app).post('/api/auth/demo').expect(200);
      const full = (await http(app).get('/api/knowledge/corpus').set(bearer(first.body.accessToken)).expect(200)).body;
      expect(full.items.length).toBeGreaterThan(80);
      // The index is synced; then the next visitor resets the demo (same user, new rows dated in the past).
      await sleep(20);
      const second = await http(app).post('/api/auth/demo').expect(200);
      expect(second.body.user.id).toBe(first.body.user.id);
      const h = bearer(second.body.accessToken);
      const next = (await http(app).get(`/api/knowledge/corpus?since=${encodeURIComponent(full.generatedAt)}`).set(h).expect(200)).body;
      const oldIds = new Set(full.items.map((i: { id: string }) => i.id));
      expect(next.items.length).toBe(full.items.length);
      expect(next.items.some((i: { id: string }) => oldIds.has(i.id))).toBe(false);
      // The old rows are reported gone, so the AI service drops them.
      expect(new Set(next.deletedIds)).toEqual(oldIds);
    });
  });

  describe('RAG corpus after a currency change', () => {
    let app: App;
    beforeAll(async () => {
      app = await createApp();
    });
    afterAll(async () => app.close());

    it('resends the items whose text holds an amount (the index kept "18,000 USD" after switching to EUR)', async () => {
      const u = await registerUser(app, { name: 'Cora Currency' });
      const h = bearer(u.token);
      const p = (await http(app).post('/api/prospects').set(h).send({ name: 'Ola Nordmann', company: 'Fjord AS', value: 18000 }).expect(201)).body;
      // The prospect was last edited long before the index's last sync.
      await app.get(DataSource).query('UPDATE prospects SET updatedAt = ? WHERE id = ?', ['2026-01-05T09:00:00.000Z', p.id]);
      const since = new Date(Date.now() - 1_000).toISOString();
      const unchanged = (await http(app).get(`/api/knowledge/corpus?since=${encodeURIComponent(since)}`).set(h).expect(200)).body;
      expect(unchanged.items.filter((i: { sourceType: string }) => i.sourceType === 'prospect')).toEqual([]);

      await http(app).patch('/api/auth/me').set(h).send({ currency: 'EUR' }).expect(200);
      const after = (await http(app).get(`/api/knowledge/corpus?since=${encodeURIComponent(since)}`).set(h).expect(200)).body;
      expect(after.items.find((i: { sourceType: string }) => i.sourceType === 'prospect')?.text).toContain('18,000 EUR');
      // Other profile edits do not resend the corpus.
      await http(app).patch('/api/auth/me').set(h).send({ name: 'Cora C.' }).expect(200);
      const later = new Date(Date.now() + 60_000).toISOString();
      expect((await http(app).get(`/api/knowledge/corpus?since=${encodeURIComponent(later)}`).set(h).expect(200)).body.items).toEqual([]);
    });
  });

  describe('cached AI on/off state', () => {
    let app: App;
    let fake: FakeAiService;
    let u: TestUser;
    let aiOn = true;
    const api = () => http(app);
    const disabled = { detail: { error: 'AI_DISABLED', message: 'AI is not configured' } };

    beforeAll(async () => {
      fake = await new FakeAiService().start();
      fake.on('GET /health', (_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(aiOn ? { status: 'ok', aiEnabled: true, providers: ['claude'], primary: 'claude' } : { status: 'ok', aiEnabled: false, providers: [], primary: null }));
      });
      // The model routes answer as the real service does once its keys are gone.
      for (const route of ['POST /v1/briefing', 'POST /v1/agent/chat']) {
        fake.on(route, (_req, res) => {
          res.writeHead(aiOn ? 200 : 503, { 'Content-Type': aiOn && route.endsWith('chat') ? 'text/event-stream' : 'application/json' });
          if (!aiOn) res.end(JSON.stringify(disabled));
          else if (route.endsWith('chat')) res.end(`data: ${JSON.stringify({ type: 'text', delta: 'hi' })}\n\ndata: {"type":"done"}\n\n`);
          else res.end(JSON.stringify({ greeting: 'Hello', summary: 'Quiet day', focus: [], warnings: [] }));
        });
      }
      fake.json('POST /v1/rag/sync', 200, { ok: true });
      // A long cache, as in production (default 30 s): the fix must not depend on it expiring.
      app = await createApp({ AI_SERVICE_URL: fake.url, AI_STATUS_CACHE_MS: '600000' });
      u = await registerUser(app, { name: 'Sam Sweep' });
    });

    afterAll(async () => {
      await app.close();
      await fake.stop();
      delete process.env.AI_STATUS_CACHE_MS;
    });

    beforeEach(async () => {
      aiOn = true;
      // Start each case with "enabled" cached.
      app.get(AiClient).invalidateStatus();
      expect((await api().get('/api/ai/status').set(bearer(u.token)).expect(200)).body.enabled).toBe(true);
    });

    it('drops the cached "enabled" as soon as a model route answers AI_DISABLED (it stayed enabled until the cache expired)', async () => {
      aiOn = false;
      // Still cached: the status alone is not re-checked before the cache expires.
      expect((await api().get('/api/ai/status').set(bearer(u.token)).expect(200)).body.enabled).toBe(true);
      const res = await api().post('/api/ai/briefing').set(bearer(u.token)).expect(503);
      expect(res.body).toEqual({ statusCode: 503, message: 'AI is not configured', error: 'AI_DISABLED' });
      expect((await api().get('/api/ai/status').set(bearer(u.token)).expect(200)).body).toEqual({ enabled: false, providers: [], primary: null });
      expect((await api().get('/api/health').expect(200)).body).toEqual({ status: 'ok', ai: { enabled: false } });
    });

    it('re-checks the AI service on ?refresh=true ("Check again" in Settings answered from the 30 s cache)', async () => {
      aiOn = false;
      expect((await api().get('/api/ai/status').set(bearer(u.token)).expect(200)).body.enabled).toBe(true);
      expect((await api().get('/api/ai/status?refresh=true').set(bearer(u.token)).expect(200)).body).toEqual({ enabled: false, providers: [], primary: null });
      aiOn = true;
      expect((await api().get('/api/ai/status?refresh=true').set(bearer(u.token)).expect(200)).body.enabled).toBe(true);
      // Any other value is the plain cached read.
      aiOn = false;
      expect((await api().get('/api/ai/status?refresh=1').set(bearer(u.token)).expect(200)).body.enabled).toBe(true);
    });

    it('does the same when the chat stream is refused with AI_DISABLED', async () => {
      aiOn = false;
      const res = await api()
        .post('/api/ai/chat')
        .set(bearer(u.token))
        .send({ message: 'hello' })
        .buffer(true)
        .parse((r, cb) => {
          let data = '';
          r.setEncoding('utf8');
          r.on('data', (c: string) => (data += c));
          r.on('end', () => cb(null, data));
        })
        .expect(200);
      expect(sseEvents(res.body as string).find((e) => e.type === 'error')?.message).toBe('AI is not configured');
      await sleep(10);
      expect((await api().get('/api/ai/status').set(bearer(u.token)).expect(200)).body.enabled).toBe(false);
    });
  });
});
