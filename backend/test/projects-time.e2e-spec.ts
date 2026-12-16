import { App, bearer, createApp, http, registerUser, TestUser } from './helpers';

describe('Projects & time tracking (e2e)', () => {
  let app: App;
  let u: TestUser;
  const api = () => http(app);
  const iso = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();
  const MIN = 60_000;

  beforeAll(async () => {
    app = await createApp();
    u = await registerUser(app);
  });
  afterAll(async () => app.close());

  it('creates projects with defaults and validates them', async () => {
    const res = await api().post('/api/projects').set(bearer(u.token)).send({ name: 'Brand site', budget: 8000, hourlyRate: 100, color: '#10b981', startDate: '2026-01-01', dueDate: '2026-03-01' }).expect(201);
    expect(res.body).toMatchObject({ name: 'Brand site', status: 'active', budget: 8000, hourlyRate: 100, color: '#10b981', taskCount: 0, doneTaskCount: 0, trackedMinutes: 0, prospectName: null });
    const def = await api().post('/api/projects').set(bearer(u.token)).send({ name: 'Defaults' }).expect(201);
    expect(def.body.color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(def.body.budget).toBeNull();
    await api().post('/api/projects').set(bearer(u.token)).send({ name: 'x', color: 'red' }).expect(400);
    await api().post('/api/projects').set(bearer(u.token)).send({ name: 'x', status: 'paused' }).expect(400);
    await api().post('/api/projects').set(bearer(u.token)).send({ name: 'x', startDate: '2026-05-01', dueDate: '2026-04-01' }).expect(400);
  });

  it('computes task counts and tracked minutes; filters by status; returns tasks in detail', async () => {
    const p = (await api().post('/api/projects').set(bearer(u.token)).send({ name: 'Counted' }).expect(201)).body;
    await api().post('/api/tasks').set(bearer(u.token)).send({ title: 'one', projectId: p.id }).expect(201);
    await api().post('/api/tasks').set(bearer(u.token)).send({ title: 'two', projectId: p.id, status: 'done' }).expect(201);
    await api().post('/api/time-entries').set(bearer(u.token)).send({ projectId: p.id, startedAt: iso(90 * MIN), endedAt: iso(30 * MIN) }).expect(201);
    const detail = await api().get(`/api/projects/${p.id}`).set(bearer(u.token)).expect(200);
    expect(detail.body).toMatchObject({ taskCount: 2, doneTaskCount: 1, trackedMinutes: 60 });
    expect(detail.body.tasks).toHaveLength(2);
    await api().patch(`/api/projects/${p.id}`).set(bearer(u.token)).send({ status: 'completed' }).expect(200);
    const completed = await api().get('/api/projects?status=completed').set(bearer(u.token)).expect(200);
    expect(completed.body.map((x: { id: string }) => x.id)).toEqual([p.id]);
    await api().patch(`/api/projects/${p.id}`).set(bearer(u.token)).send({ name: null }).expect(400);
  });

  it('deleting a project unlinks tasks, time entries and docs', async () => {
    const p = (await api().post('/api/projects').set(bearer(u.token)).send({ name: 'Temp' }).expect(201)).body;
    const t = (await api().post('/api/tasks').set(bearer(u.token)).send({ title: 'pt', projectId: p.id }).expect(201)).body;
    const e = (await api().post('/api/time-entries').set(bearer(u.token)).send({ projectId: p.id, startedAt: iso(20 * MIN), endedAt: iso(10 * MIN) }).expect(201)).body;
    const d = (await api().post('/api/knowledge').set(bearer(u.token)).send({ title: 'pd', content: 'x', projectId: p.id }).expect(201)).body;
    await api().delete(`/api/projects/${p.id}`).set(bearer(u.token)).expect(200, { ok: true });
    expect((await api().get(`/api/tasks/${t.id}`).set(bearer(u.token))).body.projectId).toBeNull();
    const entries = await api().get('/api/time-entries').set(bearer(u.token)).expect(200);
    expect(entries.body.find((x: { id: string }) => x.id === e.id).projectId).toBeNull();
    expect((await api().get(`/api/knowledge/${d.id}`).set(bearer(u.token))).body.projectId).toBeNull();
  });

  it('running/stop return JSON null when nothing is running', async () => {
    const v = await registerUser(app);
    const running = await api().get('/api/time-entries/running').set(bearer(v.token)).expect(200);
    expect(running.headers['content-type']).toMatch(/application\/json/);
    expect(running.text).toBe('null');
    const stop = await api().post('/api/time-entries/stop').set(bearer(v.token)).expect(200);
    expect(stop.text).toBe('null');
  });

  it('start stops any running timer first; stop finishes it', async () => {
    const v = await registerUser(app);
    const task = (await api().post('/api/tasks').set(bearer(v.token)).send({ title: 'Timed task' }).expect(201)).body;
    const first = await api().post('/api/time-entries/start').set(bearer(v.token)).send({ description: 'first', taskId: task.id }).expect(201);
    expect(first.body).toMatchObject({ description: 'first', taskId: task.id, taskTitle: 'Timed task', endedAt: null, billable: true, minutes: 0 });
    const second = await api().post('/api/time-entries/start').set(bearer(v.token)).send({ description: 'second', billable: false }).expect(201);
    const running = await api().get('/api/time-entries/running').set(bearer(v.token)).expect(200);
    expect(running.body.id).toBe(second.body.id);
    const all = await api().get('/api/time-entries').set(bearer(v.token)).expect(200);
    expect(all.body).toHaveLength(2);
    expect(all.body.find((e: { id: string }) => e.id === first.body.id).endedAt).not.toBeNull();
    const stopped = await api().post('/api/time-entries/stop').set(bearer(v.token)).expect(200);
    expect(stopped.body.id).toBe(second.body.id);
    expect(stopped.body.endedAt).toMatch(/Z$/);
    expect((await api().get('/api/time-entries/running').set(bearer(v.token))).text).toBe('null');
  });

  it('manual entries: minutes computed, end must be after start, task links inherit the project', async () => {
    const p = (await api().post('/api/projects').set(bearer(u.token)).send({ name: 'Manual proj' }).expect(201)).body;
    const t = (await api().post('/api/tasks').set(bearer(u.token)).send({ title: 'Manual task', projectId: p.id }).expect(201)).body;
    const e = await api().post('/api/time-entries').set(bearer(u.token)).send({ taskId: t.id, startedAt: iso(75 * MIN + 20_000), endedAt: iso(0) }).expect(201);
    expect(e.body).toMatchObject({ minutes: 75, taskTitle: 'Manual task', projectId: p.id, projectName: 'Manual proj', billable: true });
    await api().post('/api/time-entries').set(bearer(u.token)).send({ startedAt: iso(0), endedAt: iso(10 * MIN) }).expect(400);
    await api().post('/api/time-entries').set(bearer(u.token)).send({ startedAt: 'yesterday', endedAt: iso(0) }).expect(400);
    const upd = await api().patch(`/api/time-entries/${e.body.id}`).set(bearer(u.token)).send({ startedAt: iso(30 * MIN), billable: false }).expect(200);
    expect(upd.body).toMatchObject({ minutes: 30, billable: false });
    const task = await api().get(`/api/tasks/${t.id}`).set(bearer(u.token)).expect(200);
    expect(task.body.trackedMinutes).toBe(30);
    await api().delete(`/api/time-entries/${e.body.id}`).set(bearer(u.token)).expect(200, { ok: true });
  });

  it('lists entries newest first with from/to and project filters', async () => {
    const v = await registerUser(app);
    const p = (await api().post('/api/projects').set(bearer(v.token)).send({ name: 'F' }).expect(201)).body;
    await api().post('/api/time-entries').set(bearer(v.token)).send({ description: 'old', startedAt: '2026-01-05T10:00:00.000Z', endedAt: '2026-01-05T11:00:00.000Z' }).expect(201);
    await api().post('/api/time-entries').set(bearer(v.token)).send({ description: 'new', projectId: p.id, startedAt: '2026-01-07T10:00:00.000Z', endedAt: '2026-01-07T10:30:00.000Z' }).expect(201);
    const all = await api().get('/api/time-entries').set(bearer(v.token)).expect(200);
    expect(all.body.map((e: { description: string }) => e.description)).toEqual(['new', 'old']);
    const ranged = await api().get('/api/time-entries?from=2026-01-05&to=2026-01-05').set(bearer(v.token)).expect(200);
    expect(ranged.body.map((e: { description: string }) => e.description)).toEqual(['old']);
    const byProject = await api().get(`/api/time-entries?projectId=${p.id}`).set(bearer(v.token)).expect(200);
    expect(byProject.body).toHaveLength(1);
    await api().get('/api/time-entries?from=01/05/2026').set(bearer(v.token)).expect(400);
  });

  it('deleting a task keeps its time entries but unlinks them', async () => {
    const t = (await api().post('/api/tasks').set(bearer(u.token)).send({ title: 'gone' }).expect(201)).body;
    const e = (await api().post('/api/time-entries').set(bearer(u.token)).send({ taskId: t.id, startedAt: iso(10 * MIN), endedAt: iso(0) }).expect(201)).body;
    await api().delete(`/api/tasks/${t.id}`).set(bearer(u.token)).expect(200);
    const all = await api().get('/api/time-entries').set(bearer(u.token)).expect(200);
    expect(all.body.find((x: { id: string }) => x.id === e.id)).toMatchObject({ taskId: null, taskTitle: null });
  });
});
