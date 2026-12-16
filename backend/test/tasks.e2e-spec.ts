import { App, bearer, createApp, http, registerUser, TestUser } from './helpers';
import { addDays, localDate } from '../src/common/utils/time';

describe('Tasks (e2e)', () => {
  let app: App;
  let u: TestUser;
  const today = localDate(new Date(), 'UTC');
  const post = (body: object) => http(app).post('/api/tasks').set(bearer(u.token)).send(body);

  beforeAll(async () => {
    app = await createApp();
    u = await registerUser(app);
  });
  afterAll(async () => app.close());

  it('creates a task with defaults and computed fields', async () => {
    const res = await post({ title: '  Write proposal  ', tags: ['sales', 'Sales', ' urgent '] }).expect(201);
    expect(res.body).toMatchObject({
      title: 'Write proposal', description: null, status: 'todo', priority: 'medium', dueDate: null, estimateMinutes: null,
      projectId: null, prospectId: null, parentId: null, tags: ['sales', 'urgent'], completedAt: null,
      projectName: null, prospectName: null, subtaskCount: 0, subtaskDoneCount: 0, trackedMinutes: 0,
    });
    expect(typeof res.body.position).toBe('number');
    expect(res.body.createdAt).toMatch(/Z$/);
  });

  it('validates input', async () => {
    const res = await post({ title: '', status: 'nope', priority: 'x', dueDate: '2026-13-01', estimateMinutes: -1, projectId: 'abc' }).expect(400);
    const msg = res.body.message.join(' ');
    for (const field of ['title', 'status', 'priority', 'dueDate', 'estimateMinutes', 'projectId']) expect(msg).toContain(field);
    await post({ title: 'x', dueDate: '2026-02-30' }).expect(400);
    await post({ title: 'x', tags: 'not-an-array' }).expect(400);
  });

  it('puts new tasks at the end of their status column', async () => {
    const a = await post({ title: 'col A', status: 'review' }).expect(201);
    const b = await post({ title: 'col B', status: 'review' }).expect(201);
    expect(b.body.position).toBeGreaterThan(a.body.position);
  });

  it('sets completedAt when done and clears it when reopened', async () => {
    const t = await post({ title: 'Finish me' }).expect(201);
    const done = await http(app).patch(`/api/tasks/${t.body.id}`).set(bearer(u.token)).send({ status: 'done' }).expect(200);
    expect(done.body.completedAt).toMatch(/Z$/);
    const reopened = await http(app).patch(`/api/tasks/${t.body.id}`).set(bearer(u.token)).send({ status: 'in_progress' }).expect(200);
    expect(reopened.body.completedAt).toBeNull();
    const createdDone = await post({ title: 'Already done', status: 'done' }).expect(201);
    expect(createdDone.body.completedAt).not.toBeNull();
  });

  it('rejects null for non-nullable fields on PATCH but allows clearing nullable ones', async () => {
    const t = await post({ title: 'Nulls', dueDate: today, description: 'd' }).expect(201);
    await http(app).patch(`/api/tasks/${t.body.id}`).set(bearer(u.token)).send({ title: null }).expect(400);
    await http(app).patch(`/api/tasks/${t.body.id}`).set(bearer(u.token)).send({ status: null }).expect(400);
    const res = await http(app).patch(`/api/tasks/${t.body.id}`).set(bearer(u.token)).send({ dueDate: null, description: null }).expect(200);
    expect(res.body).toMatchObject({ dueDate: null, description: null });
  });

  it('handles subtasks: counts, detail and cascade delete', async () => {
    const parent = await post({ title: 'Parent' }).expect(201);
    const s1 = await post({ title: 'Sub 1', parentId: parent.body.id }).expect(201);
    await post({ title: 'Sub 2', parentId: parent.body.id, status: 'done' }).expect(201);
    // only one level of nesting
    await post({ title: 'Sub-sub', parentId: s1.body.id }).expect(400);

    const detail = await http(app).get(`/api/tasks/${parent.body.id}`).set(bearer(u.token)).expect(200);
    expect(detail.body.subtaskCount).toBe(2);
    expect(detail.body.subtaskDoneCount).toBe(1);
    expect(detail.body.subtasks.map((s: { title: string }) => s.title).sort()).toEqual(['Sub 1', 'Sub 2']);

    const children = await http(app).get(`/api/tasks?parentId=${parent.body.id}`).set(bearer(u.token)).expect(200);
    expect(children.body).toHaveLength(2);
    const top = await http(app).get('/api/tasks').set(bearer(u.token)).expect(200);
    expect(top.body.find((t: { id: string }) => t.id === s1.body.id)).toBeUndefined();

    const del = await http(app).delete(`/api/tasks/${parent.body.id}`).set(bearer(u.token)).expect(200);
    expect(del.body).toEqual({ ok: true });
    await http(app).get(`/api/tasks/${s1.body.id}`).set(bearer(u.token)).expect(404);
  });

  it('filters tasks by status, priority, due, q and includeDone', async () => {
    const v = await registerUser(app);
    const mk = (body: object) => http(app).post('/api/tasks').set(bearer(v.token)).send(body).expect(201);
    await mk({ title: 'Overdue invoice', dueDate: addDays(today, -2), priority: 'high' });
    await mk({ title: 'Due today call', dueDate: today });
    await mk({ title: 'Later thing', dueDate: addDays(today, 30) });
    await mk({ title: 'This week', dueDate: addDays(today, 3) });
    await mk({ title: 'No date' });
    await mk({ title: 'Done overdue', dueDate: addDays(today, -1), status: 'done' });
    const get = async (qs: string) => (await http(app).get(`/api/tasks${qs}`).set(bearer(v.token)).expect(200)).body.map((t: { title: string }) => t.title);

    expect(await get('')).toHaveLength(6);
    expect(await get('?includeDone=false')).toHaveLength(5);
    expect(await get('?includeDone=true')).toHaveLength(6);
    expect(await get('?status=done')).toEqual(['Done overdue']);
    expect(await get('?priority=high')).toEqual(['Overdue invoice']);
    expect(await get('?due=overdue')).toEqual(['Overdue invoice']);
    expect(await get('?due=today')).toEqual(['Due today call']);
    expect((await get('?due=week')).sort()).toEqual(['Due today call', 'This week']);
    expect(await get('?due=none')).toEqual(['No date']);
    expect(await get('?q=INVOICE')).toEqual(['Overdue invoice']);
    await http(app).get('/api/tasks?includeDone=maybe').set(bearer(v.token)).expect(400);
    await http(app).get('/api/tasks?due=yesterday').set(bearer(v.token)).expect(400);
  });

  it('reorders tasks across columns in one transaction', async () => {
    const v = await registerUser(app);
    const mk = async (title: string) => (await http(app).post('/api/tasks').set(bearer(v.token)).send({ title }).expect(201)).body;
    const a = await mk('A');
    const b = await mk('B');
    const c = await mk('C');
    const res = await http(app)
      .post('/api/tasks/reorder')
      .set(bearer(v.token))
      .send({ items: [{ id: c.id, status: 'todo', position: 0 }, { id: a.id, status: 'todo', position: 1 }, { id: b.id, status: 'done', position: 0 }] })
      .expect(200);
    expect(res.body).toEqual({ ok: true });
    const todo = await http(app).get('/api/tasks?status=todo').set(bearer(v.token)).expect(200);
    expect(todo.body.map((t: { title: string }) => t.title)).toEqual(['C', 'A']);
    const bAfter = await http(app).get(`/api/tasks/${b.id}`).set(bearer(v.token)).expect(200);
    expect(bAfter.body.status).toBe('done');
    expect(bAfter.body.completedAt).not.toBeNull();

    // an unknown id rolls the whole batch back
    await http(app)
      .post('/api/tasks/reorder')
      .set(bearer(v.token))
      .send({ items: [{ id: a.id, status: 'review', position: 0 }, { id: '00000000-0000-4000-8000-000000000000', status: 'todo', position: 1 }] })
      .expect(404);
    const aAfter = await http(app).get(`/api/tasks/${a.id}`).set(bearer(v.token)).expect(200);
    expect(aAfter.body.status).toBe('todo');
    await http(app).post('/api/tasks/reorder').set(bearer(v.token)).send({ items: [] }).expect(400);
  });

  it('links tasks to projects and prospects with display names', async () => {
    const project = await http(app).post('/api/projects').set(bearer(u.token)).send({ name: 'Website' }).expect(201);
    const prospect = await http(app).post('/api/prospects').set(bearer(u.token)).send({ name: 'Jane', company: 'Acme' }).expect(201);
    const t = await post({ title: 'Linked', projectId: project.body.id, prospectId: prospect.body.id }).expect(201);
    expect(t.body).toMatchObject({ projectName: 'Website', prospectName: 'Jane' });
    const byProject = await http(app).get(`/api/tasks?projectId=${project.body.id}`).set(bearer(u.token)).expect(200);
    expect(byProject.body).toHaveLength(1);
    await post({ title: 'bad link', projectId: '00000000-0000-4000-8000-000000000000' }).expect(404);
  });

  it('returns 404 for unknown ids and 400 for malformed ids', async () => {
    await http(app).get('/api/tasks/00000000-0000-4000-8000-000000000000').set(bearer(u.token)).expect(404);
    await http(app).delete('/api/tasks/00000000-0000-4000-8000-000000000000').set(bearer(u.token)).expect(404);
    await http(app).get('/api/tasks/not-a-uuid').set(bearer(u.token)).expect((r) => expect([400, 404]).toContain(r.status));
  });
});
