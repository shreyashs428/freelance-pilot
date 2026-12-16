import { DataSource } from 'typeorm';
import { App, bearer, createApp, FakeAiService, http, registerUser, TestUser } from './helpers';

describe('Production readiness: account security, goal, onboarding, timesheet (e2e)', () => {
  let app: App;
  let fake: FakeAiService;
  const api = () => http(app);

  beforeAll(async () => {
    fake = await new FakeAiService().start();
    fake.json('GET /health', 200, { status: 'ok', aiEnabled: true, providers: ['claude'], primary: 'claude' });
    fake.json('POST /v1/rag/purge', 200, { status: 'purged', chunks: 3 });
    fake.json('POST /v1/rag/sync', 202, { status: 'scheduled' });
    fake.json('POST /v1/briefing', 200, { greeting: 'Hi', summary: 'Ok', focus: [], warnings: [] });
    app = await createApp({ AI_SERVICE_URL: fake.url, AI_RATE_LIMIT: '2' });
  });

  afterAll(async () => {
    await app.close();
    await fake.stop();
  });

  describe('password change and sessions', () => {
    let u: TestUser;
    beforeAll(async () => {
      u = await registerUser(app);
    });

    it('rejects a wrong current password, the same password and short ones', async () => {
      const wrong = await api().post('/api/auth/password').set(bearer(u.token)).send({ currentPassword: 'nope-nope', newPassword: 'brand-new-pass' }).expect(401);
      expect(wrong.body.error).toBe('WRONG_PASSWORD');
      await api().post('/api/auth/password').set(bearer(u.token)).send({ currentPassword: 'password123', newPassword: 'password123' }).expect(400);
      await api().post('/api/auth/password').set(bearer(u.token)).send({ currentPassword: 'password123', newPassword: 'short' }).expect(400);
      await api().get('/api/auth/me').set(bearer(u.token)).expect(200);
    });

    it('changes the password, signs out other sessions and returns a fresh token', async () => {
      const other = (await api().post('/api/auth/login').send({ email: u.user.email, password: 'password123' }).expect(200)).body.accessToken;
      const res = await api().post('/api/auth/password').set(bearer(u.token)).send({ currentPassword: 'password123', newPassword: 'brand-new-pass' }).expect(200);
      expect(res.body.user.email).toBe(u.user.email);
      await api().get('/api/auth/me').set(bearer(u.token)).expect(401);
      await api().get('/api/auth/me').set(bearer(other)).expect(401);
      await api().get('/api/auth/me').set(bearer(res.body.accessToken)).expect(200);
      await api().post('/api/auth/login').send({ email: u.user.email, password: 'password123' }).expect(401);
      const login = await api().post('/api/auth/login').send({ email: u.user.email, password: 'brand-new-pass' }).expect(200);
      u.token = login.body.accessToken;
    });

    it('signs out everywhere', async () => {
      const second = (await api().post('/api/auth/login').send({ email: u.user.email, password: 'brand-new-pass' }).expect(200)).body.accessToken;
      const res = await api().post('/api/auth/sessions/revoke').set(bearer(u.token)).expect(200);
      await api().get('/api/tasks').set(bearer(u.token)).expect(401);
      await api().get('/api/tasks').set(bearer(second)).expect(401);
      await api().get('/api/tasks').set(bearer(res.body.accessToken)).expect(200);
    });
  });

  describe('demo account guard', () => {
    it('cannot change the demo password or delete the demo account, but can export it', async () => {
      const demo = (await api().post('/api/auth/demo').expect(200)).body.accessToken;
      await api().post('/api/auth/password').set(bearer(demo)).send({ currentPassword: 'whatever', newPassword: 'whatever-new' }).expect(403);
      await api().delete('/api/auth/me').set(bearer(demo)).send({ password: 'whatever' }).expect(403);
      const exp = await api().get('/api/auth/export').set(bearer(demo)).expect(200);
      expect(exp.body.counts.prospects).toBeGreaterThan(0);
      expect(exp.body.counts.invoices).toBeGreaterThan(0);
    });
  });

  describe('export and deletion', () => {
    let u: TestUser;
    let bystander: TestUser;
    beforeAll(async () => {
      u = await registerUser(app, { name: 'Leaving Soon' });
      bystander = await registerUser(app);
      const p = (await api().post('/api/prospects').set(bearer(u.token)).send({ name: 'Ana Ruiz', company: 'Ruiz & Co', value: 4000 }).expect(201)).body;
      await api().post(`/api/prospects/${p.id}/activities`).set(bearer(u.token)).send({ type: 'call', content: 'Intro call' }).expect(201);
      await api().post('/api/tasks').set(bearer(u.token)).send({ title: 'Send proposal', prospectId: p.id, recurrence: { freq: 'weekly', interval: 1, weekdays: [1] } }).expect(201);
      await api().post('/api/knowledge').set(bearer(u.token)).send({ title: 'Rate card', kind: 'note', content: 'Design: $90/h' }).expect(201);
      await api().post('/api/tasks').set(bearer(bystander.token)).send({ title: 'Not yours' }).expect(201);
    });

    it('exports every collection as JSON without secrets', async () => {
      const res = await api().get('/api/auth/export').set(bearer(u.token)).expect(200);
      expect(res.headers['content-disposition']).toMatch(/attachment; filename="freelancepilot-export-\d{4}-\d{2}-\d{2}\.json"/);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toMatchObject({ format: 'freelancepilot-export', version: 1, user: { email: u.user.email } });
      expect(res.body.counts).toMatchObject({ prospects: 1, activities: 1, tasks: 1, knowledgeDocs: 1, invoices: 0 });
      expect(res.body.data.tasks[0]).toMatchObject({ title: 'Send proposal', recurrence: { freq: 'weekly' } });
      const raw = JSON.stringify(res.body);
      expect(raw).not.toMatch(/passwordHash|sessionVersion|"userId"/);
      expect(raw).not.toContain('Not yours');
    });

    it('needs the right password, then deletes everything and purges the retrieval index', async () => {
      await api().delete('/api/auth/me').set(bearer(u.token)).send({ password: 'wrong-password' }).expect(401);
      await api().delete('/api/auth/me').set(bearer(u.token)).send({}).expect(400);
      const res = await api().delete('/api/auth/me').set(bearer(u.token)).send({ password: 'password123' }).expect(200);
      expect(res.body).toEqual({ ok: true, ragPurged: true });
      expect(fake.last('/v1/rag/purge')!.body).toEqual({ userToken: u.token });
      expect(fake.last('/v1/rag/purge')!.headers['x-internal-key']).toBe('test-internal-key');
      await api().get('/api/auth/me').set(bearer(u.token)).expect(401);
      await api().post('/api/auth/login').send({ email: u.user.email, password: 'password123' }).expect(401);
      const ds = app.get(DataSource);
      for (const table of ['prospects', 'activities', 'tasks', 'knowledge_docs', 'rag_tombstones']) {
        const [{ n }] = await ds.query(`SELECT COUNT(*) AS n FROM ${table} WHERE userId = ?`, [u.user.id]);
        expect([table, n]).toEqual([table, 0]);
      }
      expect((await api().get('/api/tasks').set(bearer(bystander.token)).expect(200)).body).toHaveLength(1);
      // The email can be used again.
      await api().post('/api/auth/register').send({ name: 'Back again', email: u.user.email, password: 'password123' }).expect(201);
    });
  });

  describe('monthly income goal', () => {
    it('validates the goal and reports pacing on the dashboard', async () => {
      const u = await registerUser(app);
      expect((await api().get('/api/dashboard').set(bearer(u.token)).expect(200)).body.goal).toBeNull();
      await api().patch('/api/auth/me').set(bearer(u.token)).send({ monthlyIncomeGoal: -5 }).expect(400);
      const me = await api().patch('/api/auth/me').set(bearer(u.token)).send({ monthlyIncomeGoal: 6000 }).expect(200);
      expect(me.body.monthlyIncomeGoal).toBe(6000);
      const today = new Date().toISOString().slice(0, 10);
      await api().post('/api/prospects').set(bearer(u.token)).send({ name: 'Closing soon', stage: 'negotiation', value: 4000, probability: 50, expectedCloseDate: today }).expect(201);
      const goal = (await api().get('/api/dashboard').set(bearer(u.token)).expect(200)).body.goal;
      expect(goal).toMatchObject({ target: 6000, collected: 0, pipelineWeighted: 2000, projected: 2000, status: 'behind', remaining: 6000 });
      expect(goal.month).toBe(today.slice(0, 7));
      await api().patch('/api/auth/me').set(bearer(u.token)).send({ monthlyIncomeGoal: null }).expect(200);
      expect((await api().get('/api/dashboard').set(bearer(u.token)).expect(200)).body.goal).toBeNull();
    });
  });

  describe('getting-started checklist', () => {
    it('derives steps from data and can be dismissed and restored', async () => {
      const u = await registerUser(app);
      const first = (await api().get('/api/onboarding').set(bearer(u.token)).expect(200)).body;
      expect(first).toMatchObject({ completed: 0, allDone: false, dismissed: false });
      expect(first.steps.map((s: { id: string }) => s.id)).toContain('copilot'); // AI is enabled on the fake service
      await api().post('/api/prospects').set(bearer(u.token)).send({ name: 'First lead' }).expect(201);
      await api().patch('/api/auth/me').set(bearer(u.token)).send({ hourlyRate: 80 }).expect(200);
      const next = (await api().get('/api/onboarding').set(bearer(u.token)).expect(200)).body;
      const done = Object.fromEntries(next.steps.map((s: { id: string; done: boolean }) => [s.id, s.done]));
      expect(done).toMatchObject({ profile: true, prospect: true, project: false });
      expect(next.completed).toBe(2);
      expect((await api().patch('/api/onboarding').set(bearer(u.token)).send({ dismissed: true }).expect(200)).body.dismissed).toBe(true);
      expect((await api().patch('/api/onboarding').set(bearer(u.token)).send({ dismissed: false }).expect(200)).body.dismissed).toBe(false);
      await api().patch('/api/onboarding').set(bearer(u.token)).send({}).expect(400);
    });
  });

  describe('timesheet', () => {
    let u: TestUser;
    let projectId: string;
    let clientId: string;
    beforeAll(async () => {
      u = await registerUser(app, { timezone: 'UTC' });
      clientId = (await api().post('/api/prospects').set(bearer(u.token)).send({ name: 'Tom Becker', company: 'Becker GmbH', stage: 'won' }).expect(201)).body.id;
      projectId = (await api().post('/api/projects').set(bearer(u.token)).send({ name: 'Shop rebuild', prospectId: clientId, hourlyRate: 120 }).expect(201)).body.id;
      const task = (await api().post('/api/tasks').set(bearer(u.token)).send({ title: 'Checkout flow', projectId }).expect(201)).body.id;
      const log = (start: string, end: string, extra: object = {}) => api().post('/api/time-entries').set(bearer(u.token)).send({ startedAt: start, endedAt: end, ...extra }).expect(201);
      await log('2026-11-02T09:00:00.000Z', '2026-11-02T11:00:00.000Z', { taskId: task, description: 'Cart' });
      await log('2026-11-03T09:00:00.000Z', '2026-11-03T09:30:00.000Z', { projectId, billable: false, description: 'Internal sync' });
      await log('2026-11-04T13:00:00.000Z', '2026-11-04T14:00:00.000Z', { description: 'Admin (no project)' });
      await log('2026-11-20T13:00:00.000Z', '2026-11-20T14:00:00.000Z', { projectId, description: 'Outside range' });
    });

    it('totals a week by day, project and task at the project rate', async () => {
      const res = await api().get('/api/reports/timesheet').query({ from: '2026-11-02', to: '2026-11-08' }).set(bearer(u.token)).expect(200);
      expect(res.body.totals).toEqual({ minutes: 210, billableMinutes: 180, nonBillableMinutes: 30, amount: 290, entries: 3, days: 7, activeDays: 3 });
      expect(res.body.byProject[0]).toMatchObject({ projectName: 'Shop rebuild', clientName: 'Becker GmbH', minutes: 150, billableMinutes: 120, amount: 240 });
      expect(res.body.byProject[1]).toMatchObject({ projectName: null, minutes: 60, amount: 50 });
      expect(res.body.entries[0]).toMatchObject({ date: '2026-11-02', taskTitle: 'Checkout flow', projectName: 'Shop rebuild', rate: 120, amount: 240 });
      expect(res.body).toMatchObject({ currency: 'USD', freelancer: { email: u.user.email }, filters: { billable: 'all' } });
    });

    it('filters by project, client and billable, and downloads CSV', async () => {
      const byProject = await api().get('/api/reports/timesheet').query({ from: '2026-11-01', to: '2026-11-30', projectId }).set(bearer(u.token)).expect(200);
      expect(byProject.body.totals.entries).toBe(3);
      expect(byProject.body.project).toEqual({ id: projectId, name: 'Shop rebuild' });
      const byClient = await api().get('/api/reports/timesheet').query({ from: '2026-11-01', to: '2026-11-30', prospectId: clientId, billable: 'billable' }).set(bearer(u.token)).expect(200);
      expect(byClient.body.totals).toMatchObject({ entries: 2, minutes: 180, billableMinutes: 180 });
      expect(byClient.body.client).toMatchObject({ name: 'Tom Becker', company: 'Becker GmbH' });
      const csv = await api().get('/api/reports/timesheet.csv').query({ from: '2026-11-02', to: '2026-11-08' }).set(bearer(u.token)).expect(200);
      expect(csv.headers['content-type']).toMatch(/text\/csv/);
      expect(csv.headers['content-disposition']).toContain('timesheet-2026-11-02-to-2026-11-08.csv');
      expect(csv.text.split('\r\n')[1]).toBe('2026-11-02,Shop rebuild,Becker GmbH,Checkout flow,Cart,2,yes,120,240,');
      expect(csv.text).toContain('Total,,,,,3.5,,,290,');
    });

    it('validates the range and ownership', async () => {
      await api().get('/api/reports/timesheet').query({ from: '2026-11-08', to: '2026-11-01' }).set(bearer(u.token)).expect(400);
      await api().get('/api/reports/timesheet').query({ from: '2025-01-01', to: '2026-11-01' }).set(bearer(u.token)).expect(400);
      const other = await registerUser(app);
      await api().get('/api/reports/timesheet').query({ projectId }).set(bearer(other.token)).expect(404);
      // Defaults to this week.
      const week = await api().get('/api/reports/timesheet').set(bearer(other.token)).expect(200);
      expect(week.body.byDay).toHaveLength(7);
    });
  });

  describe('AI rate limit', () => {
    it('limits model-backed routes per account and answers 429 with Retry-After', async () => {
      const a = await registerUser(app);
      const b = await registerUser(app);
      await api().post('/api/ai/briefing').set(bearer(a.token)).expect(200);
      await api().post('/api/ai/briefing').set(bearer(a.token)).expect(200);
      const limited = await api().post('/api/ai/briefing').set(bearer(a.token)).expect(429);
      expect(limited.body.error).toBe('AI_RATE_LIMITED');
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
      // Another account has its own budget; routes over stored data are not limited.
      await api().post('/api/ai/briefing').set(bearer(b.token)).expect(200);
      await api().get('/api/ai/conversations').set(bearer(a.token)).expect(200);
    });
  });

  describe('indexes', () => {
    it('has the indexes the hot queries rely on', async () => {
      const ds = app.get(DataSource);
      const rows: { tbl_name: string; sql: string | null }[] = await ds.query(`SELECT tbl_name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL`);
      const has = (table: string, cols: string) => rows.some((r) => r.tbl_name === table && (r.sql ?? '').replace(/["\s]/g, '').includes(`(${cols})`));
      expect(has('tasks', 'userId,dueDate')).toBe(true);
      expect(has('tasks', 'userId,status,position')).toBe(true);
      expect(has('projects', 'userId,status')).toBe(true);
      expect(has('prospects', 'userId,expectedCloseDate')).toBe(true);
      expect(has('time_entries', 'userId,billable,invoiceId')).toBe(true);
      expect(has('knowledge_docs', 'userId,updatedAt')).toBe(true);
      expect(has('invoices', 'userId,status,dueDate')).toBe(true);
    });
  });
});
