import { App, bearer, createApp, http, registerUser, TestUser } from './helpers';

describe('User isolation (e2e)', () => {
  let app: App;
  let a: TestUser;
  let b: TestUser;
  const ids: Record<string, string> = {};
  const api = () => http(app);

  beforeAll(async () => {
    app = await createApp();
    a = await registerUser(app);
    b = await registerUser(app);
    const post = (path: string, body: object) => api().post(path).set(bearer(a.token)).send(body).expect(201).then((r) => r.body.id as string);
    ids.prospect = await post('/api/prospects', { name: 'Secret client' });
    ids.project = await post('/api/projects', { name: 'Secret project' });
    ids.task = await post('/api/tasks', { title: 'Secret task' });
    ids.followUp = await post('/api/follow-ups', { prospectId: ids.prospect, title: 'Secret fu', dueAt: new Date().toISOString() });
    ids.timeEntry = await post('/api/time-entries', { startedAt: new Date(Date.now() - 600_000).toISOString(), endedAt: new Date().toISOString() });
    ids.doc = await post('/api/knowledge', { title: 'Secret doc', content: 'top secret rates' });
    await api().post('/api/time-entries/start').set(bearer(a.token)).send({ description: 'A running' }).expect(201);
  });
  afterAll(async () => app.close());

  const asB = () => ({ get: (p: string) => api().get(p).set(bearer(b.token)), patch: (p: string, body: object) => api().patch(p).set(bearer(b.token)).send(body), del: (p: string) => api().delete(p).set(bearer(b.token)), post: (p: string, body: object) => api().post(p).set(bearer(b.token)).send(body) });

  it('returns 404 on GET of another user’s records', async () => {
    await asB().get(`/api/tasks/${ids.task}`).expect(404);
    await asB().get(`/api/prospects/${ids.prospect}`).expect(404);
    await asB().get(`/api/prospects/${ids.prospect}/activities`).expect(404);
    await asB().get(`/api/projects/${ids.project}`).expect(404);
    await asB().get(`/api/knowledge/${ids.doc}`).expect(404);
  });

  it('returns 404 on PATCH/DELETE of another user’s records', async () => {
    await asB().patch(`/api/tasks/${ids.task}`, { title: 'hacked' }).expect(404);
    await asB().patch(`/api/prospects/${ids.prospect}`, { name: 'hacked' }).expect(404);
    await asB().patch(`/api/projects/${ids.project}`, { name: 'hacked' }).expect(404);
    await asB().patch(`/api/follow-ups/${ids.followUp}`, { done: true }).expect(404);
    await asB().patch(`/api/time-entries/${ids.timeEntry}`, { billable: false }).expect(404);
    await asB().patch(`/api/knowledge/${ids.doc}`, { title: 'hacked' }).expect(404);
    await asB().del(`/api/tasks/${ids.task}`).expect(404);
    await asB().del(`/api/prospects/${ids.prospect}`).expect(404);
    await asB().del(`/api/projects/${ids.project}`).expect(404);
    await asB().del(`/api/follow-ups/${ids.followUp}`).expect(404);
    await asB().del(`/api/time-entries/${ids.timeEntry}`).expect(404);
    await asB().del(`/api/knowledge/${ids.doc}`).expect(404);
  });

  it('refuses links and reorders that reference another user’s ids', async () => {
    await asB().post('/api/tasks', { title: 'x', projectId: ids.project }).expect(404);
    await asB().post('/api/tasks', { title: 'x', prospectId: ids.prospect }).expect(404);
    await asB().post('/api/tasks', { title: 'x', parentId: ids.task }).expect(404);
    await asB().post('/api/follow-ups', { prospectId: ids.prospect, title: 'x', dueAt: new Date().toISOString() }).expect(404);
    await asB().post(`/api/prospects/${ids.prospect}/activities`, { type: 'note', content: 'x' }).expect(404);
    await asB().post('/api/time-entries/start', { taskId: ids.task }).expect(404);
    await asB().post('/api/knowledge', { title: 'x', content: 'y', projectId: ids.project }).expect(404);
    await asB().post('/api/tasks/reorder', { items: [{ id: ids.task, status: 'done', position: 0 }] }).expect(404);
    await asB().post('/api/prospects/reorder', { items: [{ id: ids.prospect, stage: 'won', position: 0 }] }).expect(404);
    await asB().post(`/api/ai/tasks/${ids.task}/breakdown`, {}).expect((r) => expect([404, 503]).toContain(r.status));
  });

  it('lists, dashboard, search, timers and corpus only show the caller’s data', async () => {
    for (const path of ['/api/tasks', '/api/prospects', '/api/projects', '/api/follow-ups?status=all', '/api/time-entries', '/api/knowledge']) {
      const res = await asB().get(path).expect(200);
      expect(res.body).toEqual([]);
    }
    expect((await asB().get('/api/time-entries/running').expect(200)).text).toBe('null');
    expect((await asB().post('/api/time-entries/stop', {}).expect(200)).text).toBe('null');
    const search = await asB().get('/api/search?q=secret').expect(200);
    expect(search.body).toEqual({ tasks: [], prospects: [], projects: [] });
    const dash = await asB().get('/api/dashboard').expect(200);
    expect(dash.body.tasks.total).toBe(0);
    const corpus = await asB().get('/api/knowledge/corpus').expect(200);
    expect(corpus.body.userId).toBe(b.user.id);
    expect(corpus.body.items).toEqual([]);
    // A's own view is intact
    expect((await api().get(`/api/tasks/${ids.task}`).set(bearer(a.token)).expect(200)).body.title).toBe('Secret task');
    expect((await api().get('/api/time-entries/running').set(bearer(a.token)).expect(200)).body.description).toBe('A running');
  });
});
