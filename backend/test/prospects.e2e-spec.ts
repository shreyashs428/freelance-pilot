import { App, bearer, createApp, http, registerUser, TestUser } from './helpers';

describe('Prospects, activities & follow-ups (e2e)', () => {
  let app: App;
  let u: TestUser;
  const api = () => http(app);
  const create = (body: object) => api().post('/api/prospects').set(bearer(u.token)).send(body);

  beforeAll(async () => {
    app = await createApp();
    u = await registerUser(app);
  });
  afterAll(async () => app.close());

  it('creates a prospect with defaults and computed fields', async () => {
    const res = await create({ name: 'Sarah Chen', company: 'Acme', email: 'sarah@acme.com', value: 12000, tags: ['saas'] }).expect(201);
    expect(res.body).toMatchObject({
      name: 'Sarah Chen', company: 'Acme', email: 'sarah@acme.com', phone: null, website: null, source: 'other', stage: 'lead',
      value: 12000, probability: 10, tags: ['saas'], notes: null, lastContactedAt: null, lostReason: null,
      nextFollowUpAt: null, openTaskCount: 0,
    });
    expect(res.body.score).toBeGreaterThanOrEqual(0);
    expect(res.body.score).toBeLessThanOrEqual(100);
  });

  it('validates prospects', async () => {
    const res = await create({ name: '', email: 'bad', stage: 'hot', source: 'tv', value: -1, probability: 101 }).expect(400);
    const msg = res.body.message.join(' ');
    for (const f of ['name', 'email', 'stage', 'source', 'value', 'probability']) expect(msg).toContain(f);
  });

  it('uses the stage default probability on create', async () => {
    const res = await create({ name: 'Neg', stage: 'negotiation' }).expect(201);
    expect(res.body.probability).toBe(80);
    const custom = await create({ name: 'Custom', stage: 'proposal', probability: 55 }).expect(201);
    expect(custom.body.probability).toBe(55);
  });

  it('PATCH stage change logs an activity, sets probability and wonAt-driven fields', async () => {
    const p = (await create({ name: 'Stage Mover', value: 5000 }).expect(201)).body;
    const moved = await api().patch(`/api/prospects/${p.id}`).set(bearer(u.token)).send({ stage: 'proposal' }).expect(200);
    expect(moved.body.stage).toBe('proposal');
    expect(moved.body.probability).toBe(60);
    const acts = await api().get(`/api/prospects/${p.id}/activities`).set(bearer(u.token)).expect(200);
    expect(acts.body).toHaveLength(1);
    expect(acts.body[0]).toMatchObject({ type: 'stage_change', prospectId: p.id });
    expect(acts.body[0].content).toMatch(/lead.*proposal/i);

    const won = await api().patch(`/api/prospects/${p.id}`).set(bearer(u.token)).send({ stage: 'won' }).expect(200);
    expect(won.body).toMatchObject({ probability: 100, score: 100 });
    const lost = await api().patch(`/api/prospects/${p.id}`).set(bearer(u.token)).send({ stage: 'lost', lostReason: 'Budget cut' }).expect(200);
    expect(lost.body).toMatchObject({ probability: 0, score: 0, lostReason: 'Budget cut' });

    // a non-stage update logs nothing
    await api().patch(`/api/prospects/${p.id}`).set(bearer(u.token)).send({ notes: 'n' }).expect(200);
    const after = await api().get(`/api/prospects/${p.id}/activities`).set(bearer(u.token)).expect(200);
    expect(after.body.filter((a: { type: string }) => a.type === 'stage_change')).toHaveLength(3);
  });

  it('reorder applies the same side effects as a PATCH stage change', async () => {
    const a = (await create({ name: 'Reorder A' }).expect(201)).body;
    const b = (await create({ name: 'Reorder B', stage: 'qualified' }).expect(201)).body;
    await api()
      .post('/api/prospects/reorder')
      .set(bearer(u.token))
      .send({ items: [{ id: a.id, stage: 'negotiation', position: 0 }, { id: b.id, stage: 'qualified', position: 5 }] })
      .expect(200, { ok: true });
    const aAfter = await api().get(`/api/prospects/${a.id}`).set(bearer(u.token)).expect(200);
    expect(aAfter.body).toMatchObject({ stage: 'negotiation', probability: 80, position: 0 });
    expect(aAfter.body.activities.filter((x: { type: string }) => x.type === 'stage_change')).toHaveLength(1);
    const bAfter = await api().get(`/api/prospects/${b.id}`).set(bearer(u.token)).expect(200);
    expect(bAfter.body).toMatchObject({ stage: 'qualified', probability: 40, position: 5 });
    expect(bAfter.body.activities).toHaveLength(0);
    const neg = await api().get('/api/prospects?stage=negotiation').set(bearer(u.token)).expect(200);
    expect(neg.body.map((p: { name: string }) => p.name)).toContain('Reorder A');
  });

  it('activities update lastContactedAt only for contact types and keep the max', async () => {
    const p = (await create({ name: 'Contacty' }).expect(201)).body;
    const note = await api().post(`/api/prospects/${p.id}/activities`).set(bearer(u.token)).send({ type: 'note', content: 'internal' }).expect(201);
    expect(note.body).toMatchObject({ type: 'note', content: 'internal', prospectId: p.id });
    let detail = await api().get(`/api/prospects/${p.id}`).set(bearer(u.token)).expect(200);
    expect(detail.body.lastContactedAt).toBeNull();

    const t1 = new Date(Date.now() - 2 * 86_400_000).toISOString();
    await api().post(`/api/prospects/${p.id}/activities`).set(bearer(u.token)).send({ type: 'call', content: 'Quoted $95/h', occurredAt: t1 }).expect(201);
    detail = await api().get(`/api/prospects/${p.id}`).set(bearer(u.token)).expect(200);
    expect(detail.body.lastContactedAt).toBe(t1);

    const older = new Date(Date.now() - 10 * 86_400_000).toISOString();
    await api().post(`/api/prospects/${p.id}/activities`).set(bearer(u.token)).send({ type: 'email', content: 'old email', occurredAt: older }).expect(201);
    detail = await api().get(`/api/prospects/${p.id}`).set(bearer(u.token)).expect(200);
    expect(detail.body.lastContactedAt).toBe(t1);
    expect(detail.body.activities.map((a: { content: string }) => a.content)).toEqual(['internal', 'Quoted $95/h', 'old email']); // newest first

    await api().post(`/api/prospects/${p.id}/activities`).set(bearer(u.token)).send({ type: 'meeting', content: 'Kickoff' }).expect(201);
    detail = await api().get(`/api/prospects/${p.id}`).set(bearer(u.token)).expect(200);
    expect(new Date(detail.body.lastContactedAt).getTime()).toBeGreaterThan(new Date(t1).getTime());
    await api().post(`/api/prospects/${p.id}/activities`).set(bearer(u.token)).send({ type: 'tweet', content: 'x' }).expect(400);
  });

  it('follow-ups: create, filters, done toggling and nextFollowUpAt', async () => {
    const p = (await create({ name: 'Followed' }).expect(201)).body;
    const h = (n: number) => new Date(Date.now() + n * 3_600_000).toISOString();
    const mk = (title: string, dueAt: string) => api().post('/api/follow-ups').set(bearer(u.token)).send({ prospectId: p.id, title, dueAt }).expect(201);
    const overdue = (await mk('Overdue', new Date(Date.now() - 3 * 86_400_000).toISOString())).body;
    const soon = (await mk('Soon', h(48))).body;
    const later = (await mk('Later', h(24 * 9))).body;
    expect(soon).toMatchObject({ prospectId: p.id, prospectName: 'Followed', channel: 'email', done: false, completedAt: null });

    const q = async (qs: string) => (await api().get(`/api/follow-ups${qs}`).set(bearer(u.token)).expect(200)).body.filter((f: { prospectId: string }) => f.prospectId === p.id).map((f: { title: string }) => f.title);
    expect(await q('')).toEqual(['Overdue', 'Soon', 'Later']);
    expect(await q('?status=overdue')).toEqual(['Overdue']);
    expect(await q(`?status=pending&prospectId=${p.id}`)).toEqual(['Overdue', 'Soon', 'Later']);

    const detail = await api().get(`/api/prospects/${p.id}`).set(bearer(u.token)).expect(200);
    expect(detail.body.nextFollowUpAt).toBe(overdue.dueAt);
    expect(detail.body.followUps).toHaveLength(3);

    const done = await api().patch(`/api/follow-ups/${overdue.id}`).set(bearer(u.token)).send({ done: true }).expect(200);
    expect(done.body.done).toBe(true);
    expect(done.body.completedAt).toMatch(/Z$/);
    expect(await q('?status=done')).toEqual(['Overdue']);
    expect(await q('?status=all')).toHaveLength(3);
    const undone = await api().patch(`/api/follow-ups/${overdue.id}`).set(bearer(u.token)).send({ done: false }).expect(200);
    expect(undone.body.completedAt).toBeNull();

    await api().delete(`/api/follow-ups/${later.id}`).set(bearer(u.token)).expect(200, { ok: true });
    expect(await q('?status=all')).toHaveLength(2);
    await api().get('/api/follow-ups?status=soonish').set(bearer(u.token)).expect(400);
    await api().post('/api/follow-ups').set(bearer(u.token)).send({ prospectId: p.id, title: 'x', dueAt: 'tomorrow' }).expect(400);
    await api().post('/api/follow-ups').set(bearer(u.token)).send({ prospectId: '00000000-0000-4000-8000-000000000000', title: 'x', dueAt: h(1) }).expect(404);
  });

  it("today's follow-ups use the user's timezone", async () => {
    const v = await registerUser(app, { timezone: 'Pacific/Kiritimati' }); // UTC+14
    const p = (await api().post('/api/prospects').set(bearer(v.token)).send({ name: 'TZ' }).expect(201)).body;
    const inTwoHours = new Date(Date.now() + 2 * 3_600_000).toISOString();
    await api().post('/api/follow-ups').set(bearer(v.token)).send({ prospectId: p.id, title: 'later today?', dueAt: inTwoHours }).expect(201);
    const today = await api().get('/api/follow-ups?status=today').set(bearer(v.token)).expect(200);
    const { localDate } = await import('../src/common/utils/time');
    const sameDay = localDate(inTwoHours, 'Pacific/Kiritimati') === localDate(new Date(), 'Pacific/Kiritimati');
    expect(today.body).toHaveLength(sameDay ? 1 : 0);
  });

  it('search filters, open task count and prospect list', async () => {
    const p = (await create({ name: 'Searchable Person', company: 'Zeta Corp', source: 'referral' }).expect(201)).body;
    await api().post('/api/tasks').set(bearer(u.token)).send({ title: 'for zeta', prospectId: p.id }).expect(201);
    await api().post('/api/tasks').set(bearer(u.token)).send({ title: 'done zeta', prospectId: p.id, status: 'done' }).expect(201);
    const list = await api().get('/api/prospects?q=zeta').set(bearer(u.token)).expect(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].openTaskCount).toBe(1);
    const bySource = await api().get('/api/prospects?source=referral').set(bearer(u.token)).expect(200);
    expect(bySource.body.map((x: { id: string }) => x.id)).toContain(p.id);
    const detail = await api().get(`/api/prospects/${p.id}`).set(bearer(u.token)).expect(200);
    expect(detail.body.tasks).toHaveLength(2);
    expect(detail.body.projects).toEqual([]);
  });

  it('deleting a prospect cascades activities/follow-ups and unlinks tasks, projects and docs', async () => {
    const p = (await create({ name: 'Doomed' }).expect(201)).body;
    await api().post(`/api/prospects/${p.id}/activities`).set(bearer(u.token)).send({ type: 'call', content: 'hello' }).expect(201);
    const fu = (await api().post('/api/follow-ups').set(bearer(u.token)).send({ prospectId: p.id, title: 'f', dueAt: new Date().toISOString() }).expect(201)).body;
    const task = (await api().post('/api/tasks').set(bearer(u.token)).send({ title: 't', prospectId: p.id }).expect(201)).body;
    const project = (await api().post('/api/projects').set(bearer(u.token)).send({ name: 'pj', prospectId: p.id }).expect(201)).body;
    const doc = (await api().post('/api/knowledge').set(bearer(u.token)).send({ title: 'd', content: 'c', prospectId: p.id }).expect(201)).body;
    expect(project.prospectName).toBe('Doomed');

    await api().delete(`/api/prospects/${p.id}`).set(bearer(u.token)).expect(200, { ok: true });
    await api().get(`/api/prospects/${p.id}`).set(bearer(u.token)).expect(404);
    await api().patch(`/api/follow-ups/${fu.id}`).set(bearer(u.token)).send({ done: true }).expect(404);
    expect((await api().get(`/api/tasks/${task.id}`).set(bearer(u.token)).expect(200)).body).toMatchObject({ prospectId: null, prospectName: null });
    expect((await api().get(`/api/projects/${project.id}`).set(bearer(u.token)).expect(200)).body).toMatchObject({ prospectId: null, prospectName: null });
    expect((await api().get(`/api/knowledge/${doc.id}`).set(bearer(u.token)).expect(200)).body).toMatchObject({ prospectId: null, prospectName: null });
  });
});
