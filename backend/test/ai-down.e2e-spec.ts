import { App, bearer, createApp, http, registerUser, TestUser } from './helpers';

const DISABLED = { statusCode: 503, message: 'AI is not configured', error: 'AI_DISABLED' };

describe('AI routes with the AI service down (e2e)', () => {
  let app: App;
  let u: TestUser;
  let taskId: string;
  let prospectId: string;
  const api = () => http(app);

  beforeAll(async () => {
    app = await createApp({ AI_SERVICE_URL: 'http://127.0.0.1:9' });
    u = await registerUser(app);
    taskId = (await api().post('/api/tasks').set(bearer(u.token)).send({ title: 'Big task' }).expect(201)).body.id;
    prospectId = (await api().post('/api/prospects').set(bearer(u.token)).send({ name: 'P' }).expect(201)).body.id;
  });
  afterAll(async () => app.close());

  it('reports AI as disabled', async () => {
    expect((await api().get('/api/ai/status').set(bearer(u.token)).expect(200)).body).toEqual({ enabled: false, providers: [], primary: null });
    expect((await api().get('/api/health').expect(200)).body).toEqual({ status: 'ok', ai: { enabled: false } });
  });

  it('requires auth on AI routes', async () => {
    await api().get('/api/ai/status').expect(401);
    await api().post('/api/ai/chat').send({ message: 'hi' }).expect(401);
  });

  it('chat answers 503 AI_DISABLED as JSON (no stream, nothing stored)', async () => {
    const res = await api().post('/api/ai/chat').set(bearer(u.token)).send({ message: 'Hello?' }).expect(503);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body).toEqual(DISABLED);
    expect((await api().get('/api/ai/conversations').set(bearer(u.token)).expect(200)).body).toEqual([]);
  });

  it('validates the chat body before anything else', async () => {
    await api().post('/api/ai/chat').set(bearer(u.token)).send({}).expect(400);
    await api().post('/api/ai/chat').set(bearer(u.token)).send({ message: 'a', action: { id: 'x', approved: true } }).expect(400);
    await api().post('/api/ai/chat').set(bearer(u.token)).send({ message: '' }).expect(400);
    await api().post('/api/ai/chat').set(bearer(u.token)).send({ message: 'x', context: { entityType: 'invoice' } }).expect(400);
  });

  it('JSON features answer 503 AI_DISABLED', async () => {
    expect((await api().post(`/api/ai/insights/prospect/${prospectId}`).set(bearer(u.token)).expect(503)).body).toEqual(DISABLED);
    expect((await api().post('/api/ai/briefing').set(bearer(u.token)).expect(503)).body).toEqual(DISABLED);
    expect((await api().post(`/api/ai/tasks/${taskId}/breakdown`).set(bearer(u.token)).send({ create: true }).expect(503)).body).toEqual(DISABLED);
    expect((await api().post('/api/ai/draft-email').set(bearer(u.token)).send({ prospectId, purpose: 'intro' }).expect(503)).body).toEqual(DISABLED);
  });

  it('RAG routes answer 503 when the service is unreachable', async () => {
    const stats = await api().get('/api/ai/rag/stats').set(bearer(u.token)).expect(503);
    expect(stats.body).toMatchObject({ statusCode: 503, error: expect.any(String) });
    await api().post('/api/ai/rag/search').set(bearer(u.token)).send({ query: 'rates' }).expect(503);
    await api().post('/api/ai/rag/reindex').set(bearer(u.token)).expect(503);
    await api().post('/api/ai/rag/search').set(bearer(u.token)).send({ query: '' }).expect(400);
  });

  it('conversation routes still work and 404 unknown ids', async () => {
    await api().get('/api/ai/conversations/00000000-0000-4000-8000-000000000000').set(bearer(u.token)).expect(404);
    await api().delete('/api/ai/conversations/00000000-0000-4000-8000-000000000000').set(bearer(u.token)).expect(404);
  });

  it('CRUD keeps working when the RAG sync hook cannot reach the AI service', async () => {
    await api().post('/api/knowledge').set(bearer(u.token)).send({ title: 'still fine', content: 'ok' }).expect(201);
  });
});
