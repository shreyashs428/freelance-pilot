import { App, bearer, createApp, http } from './helpers';

describe('Demo data (e2e)', () => {
  let app: App;
  beforeAll(async () => {
    app = await createApp({ ALLOW_DEMO: 'true' });
  });
  afterAll(async () => app.close());

  it('creates the demo user with a rich dataset', async () => {
    const res = await http(app).post('/api/auth/demo').expect(200);
    expect(res.body.user).toMatchObject({ email: 'demo@freelancepilot.app', name: expect.any(String) });
    const h = bearer(res.body.accessToken);
    const [tasks, prospects, projects, followUps, entries, docs, dash] = await Promise.all(
      ['/api/tasks?includeDone=true', '/api/prospects', '/api/projects', '/api/follow-ups?status=all', '/api/time-entries', '/api/knowledge', '/api/dashboard'].map((p) =>
        http(app).get(p).set(h).expect(200).then((r) => r.body),
      ),
    );
    expect(tasks.length).toBeGreaterThanOrEqual(30);
    expect(prospects.length).toBeGreaterThanOrEqual(12);
    expect(new Set(prospects.map((p: { stage: string }) => p.stage)).size).toBe(7);
    expect(projects).toHaveLength(4);
    expect(projects.some((p: { status: string }) => p.status === 'completed')).toBe(true);
    expect(followUps.length).toBeGreaterThanOrEqual(8);
    expect(entries.length).toBeGreaterThanOrEqual(20);
    expect(docs).toHaveLength(10);
    expect(dash.revenue.wonByMonth.filter((m: { value: number }) => m.value > 0).length).toBeGreaterThanOrEqual(5);
    expect(dash.followUps.overdue).toBeGreaterThan(0);
    expect(dash.tasks.overdue).toBeGreaterThan(0);
    const corpus = (await http(app).get('/api/knowledge/corpus').set(h).expect(200)).body;
    expect(corpus.items.length).toBeGreaterThan(80);
    const acme = corpus.items.filter((i: { text: string }) => /acme/i.test(i.text));
    expect(acme.length).toBeGreaterThan(3);
  });

  it('wipes and recreates the dataset on a second call, keeping the same user', async () => {
    const first = await http(app).post('/api/auth/demo').expect(200);
    const before = (await http(app).get('/api/tasks').set(bearer(first.body.accessToken)).expect(200)).body;
    const second = await http(app).post('/api/auth/demo').expect(200);
    expect(second.body.user.id).toBe(first.body.user.id);
    const after = (await http(app).get('/api/tasks').set(bearer(second.body.accessToken)).expect(200)).body;
    expect(after).toHaveLength(before.length);
    expect(after.map((t: { id: string }) => t.id)).not.toContain(before[0].id);
    // old token still identifies the same user
    await http(app).get('/api/auth/me').set(bearer(first.body.accessToken)).expect(200);
  });
});

describe('Demo data disabled (e2e)', () => {
  let app: App;
  beforeAll(async () => {
    app = await createApp({ ALLOW_DEMO: 'false' });
  });
  afterAll(async () => {
    process.env.ALLOW_DEMO = 'true';
    await app.close();
  });

  it('returns 403 when ALLOW_DEMO=false', async () => {
    const res = await http(app).post('/api/auth/demo').expect(403);
    expect(res.body).toMatchObject({ statusCode: 403, error: 'Forbidden' });
  });
});
