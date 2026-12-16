import { App, bearer, createApp, FakeAiService, http, registerUser } from './helpers';

/** Round 6 (bug round 1): authentication, demo guards and per-account AI budgets. */
describe('Auth and isolation hardening (e2e)', () => {
  let app: App;
  let fake: FakeAiService;
  const api = () => http(app);

  beforeAll(async () => {
    fake = await new FakeAiService().start();
    fake.json('GET /health', 200, { status: 'ok', aiEnabled: true, providers: ['claude'], primary: 'claude' });
    fake.json('POST /v1/rag/sync', 202, { status: 'scheduled' });
    fake.json('POST /v1/rag/search', 200, { query: 'x', results: [], degraded: [] });
    fake.json('POST /v1/rag/reindex', 200, { status: 'reindexed' });
    app = await createApp({ AI_SERVICE_URL: fake.url, AI_RATE_LIMIT: '2' });
  });

  afterAll(async () => {
    await app.close();
    await fake.stop();
  });

  describe('reserved demo email', () => {
    it('cannot be registered, before or after the demo account exists, in any letter case', async () => {
      // Before the first "Try the demo" the account does not exist yet: whoever registered it would
      // have their data wiped and their session handed to every demo visitor.
      const early = await api().post('/api/auth/register').send({ name: 'Mallory', email: 'Demo@FreelancePilot.app', password: 'password123' }).expect(409);
      expect(early.body.message).toMatch(/reserved/i);
      const demo = await api().post('/api/auth/demo').expect(200);
      expect(demo.body.user.name).not.toBe('Mallory');
      await api().post('/api/auth/register').send({ name: 'Mallory', email: ' demo@freelancepilot.app ', password: 'password123' }).expect(409);
    });
  });

  describe('demo account guard', () => {
    it('does not let one demo visitor sign every other demo visitor out', async () => {
      const first = (await api().post('/api/auth/demo').expect(200)).body.accessToken;
      const second = (await api().post('/api/auth/demo').expect(200)).body.accessToken;
      const res = await api().post('/api/auth/sessions/revoke').set(bearer(second)).expect(403);
      expect(res.body.message).toMatch(/demo account/i);
      await api().get('/api/auth/me').set(bearer(first)).expect(200);
      await api().get('/api/auth/me').set(bearer(second)).expect(200);
    });

    it('still lets a normal account sign out everywhere', async () => {
      const u = await registerUser(app);
      const res = await api().post('/api/auth/sessions/revoke').set(bearer(u.token)).expect(200);
      await api().get('/api/auth/me').set(bearer(u.token)).expect(401);
      await api().get('/api/auth/me').set(bearer(res.body.accessToken)).expect(200);
    });
  });

  describe('AI budget on retrieval routes', () => {
    it('counts knowledge search (LLM expansion/rerank) and reindexing (re-embedding) against the per-account AI limit', async () => {
      const a = await registerUser(app);
      const b = await registerUser(app);
      await api().post('/api/ai/rag/search').set(bearer(a.token)).send({ query: 'rates' }).expect(200);
      await api().post('/api/ai/rag/reindex').set(bearer(a.token)).expect(200);
      const limited = await api().post('/api/ai/rag/search').set(bearer(a.token)).send({ query: 'rates' }).expect(429);
      expect(limited.body.error).toBe('AI_RATE_LIMITED');
      await api().post('/api/ai/rag/reindex').set(bearer(a.token)).expect(429);
      // Other accounts keep their own budget; reading stored stats is not a model call.
      await api().post('/api/ai/rag/search').set(bearer(b.token)).send({ query: 'rates' }).expect(200);
    });
  });
});
