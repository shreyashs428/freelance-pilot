import { App, bearer, createApp, http, registerUser, TestUser } from './helpers';

/** Round 8 (bug round 3): money and numbers. */
describe('Money and numbers (e2e)', () => {
  let app: App;
  const api = () => http(app);

  beforeAll(async () => {
    app = await createApp();
  });
  afterAll(async () => app.close());

  const invoice = async (who: TestUser, unitPrice: number, status?: 'sent' | 'paid') => {
    const inv = (await api().post('/api/invoices').set(bearer(who.token)).send({ clientName: 'Acme', items: [{ description: 'Work', quantity: 1, unitPrice }], taxRate: 0 }).expect(201)).body;
    if (status) await api().patch(`/api/invoices/${inv.id}`).set(bearer(who.token)).send({ status: 'sent' }).expect(200);
    if (status === 'paid') await api().patch(`/api/invoices/${inv.id}`).set(bearer(who.token)).send({ status: 'paid' }).expect(200);
    return inv as { id: string; currency: string };
  };

  it('keeps invoices in another currency out of the headline receivables, and drafts follow a currency change', async () => {
    const u = await registerUser(app);
    await invoice(u, 1000, 'sent');
    await invoice(u, 300, 'paid');
    await api().patch('/api/auth/me').set(bearer(u.token)).send({ currency: 'EUR' }).expect(200);
    const draft = await invoice(u, 50); // created in EUR
    expect(draft.currency).toBe('EUR');
    await invoice(u, 200, 'sent'); // EUR

    const s = (await api().get('/api/invoices/summary').set(bearer(u.token)).expect(200)).body;
    expect(s.currency).toBe('EUR');
    expect(s).toMatchObject({ outstanding: 200, outstandingCount: 1, paidThisMonth: 0, draftCount: 1, draftTotal: 50 });
    expect(s.byClient).toEqual([expect.objectContaining({ outstanding: 200 })]);
    expect(s.otherCurrencies).toEqual([{ currency: 'USD', outstanding: 1000, overdue: 0, paidThisMonth: 300, invoiceCount: 2 }]);

    const d = (await api().get('/api/dashboard').set(bearer(u.token)).expect(200)).body;
    expect(d.invoices).toMatchObject({ outstanding: 200, paidThisMonth: 0 });

    // A USD draft made before the change is re-labelled EUR (nothing has been sent yet).
    const u2 = await registerUser(app);
    const old = await invoice(u2, 80);
    await api().patch('/api/auth/me').set(bearer(u2.token)).send({ currency: 'GBP' }).expect(200);
    expect((await api().get(`/api/invoices/${old.id}`).set(bearer(u2.token)).expect(200)).body.currency).toBe('GBP');
  });

  it('reports billable minutes per project so earnings and budget use exclude non-billable time', async () => {
    const u = await registerUser(app);
    const project = (await api().post('/api/projects').set(bearer(u.token)).send({ name: 'Site', hourlyRate: 100, budget: 1000 }).expect(201)).body;
    const log = (startedAt: string, endedAt: string, billable: boolean) =>
      api().post('/api/time-entries').set(bearer(u.token)).send({ projectId: project.id, startedAt, endedAt, billable }).expect(201);
    await log('2026-11-02T09:00:00Z', '2026-11-02T11:00:00Z', true);
    await log('2026-11-02T12:00:00Z', '2026-11-02T13:00:00Z', false);
    const got = (await api().get(`/api/projects/${project.id}`).set(bearer(u.token)).expect(200)).body;
    expect(got).toMatchObject({ trackedMinutes: 180, billableMinutes: 120 });
    const listed = (await api().get('/api/projects').set(bearer(u.token)).expect(200)).body;
    expect(listed[0]).toMatchObject({ trackedMinutes: 180, billableMinutes: 120 });
  });

  it('reports no win rate (null) until a deal has been won or lost', async () => {
    const u = await registerUser(app);
    await api().post('/api/prospects').set(bearer(u.token)).send({ name: 'Open deal', value: 5000 }).expect(201);
    expect((await api().get('/api/dashboard').set(bearer(u.token)).expect(200)).body.prospects.winRate).toBeNull();
    await api().post('/api/prospects').set(bearer(u.token)).send({ name: 'Lost deal', stage: 'lost' }).expect(201);
    expect((await api().get('/api/dashboard').set(bearer(u.token)).expect(200)).body.prospects.winRate).toBe(0);
  });

  it('lets a forgotten timer that ran past 24 hours be renamed or made non-billable', async () => {
    const u = await registerUser(app);
    const started = (await api().post('/api/time-entries/start').set(bearer(u.token)).send({ description: 'Oops' }).expect(201)).body;
    const threeDaysAgo = new Date(Date.now() - 3 * 86_400_000).toISOString();
    await api().patch(`/api/time-entries/${started.id}`).set(bearer(u.token)).send({ startedAt: threeDaysAgo }).expect(200);
    const stopped = (await api().post('/api/time-entries/stop').set(bearer(u.token)).expect(200)).body;
    expect(stopped.minutes).toBeGreaterThan(24 * 60);
    await api().patch(`/api/time-entries/${started.id}`).set(bearer(u.token)).send({ description: 'Forgot to stop', billable: false }).expect(200);
    // Changing the times still has to give a range of at most 24 hours.
    await api().patch(`/api/time-entries/${started.id}`).set(bearer(u.token)).send({ startedAt: new Date(Date.now() - 2 * 86_400_000).toISOString() }).expect(400);
  });

  it('bills time logged on a task in a project at the project rate even when the entry has no project', async () => {
    const u = await registerUser(app, { timezone: 'UTC' });
    await api().patch('/api/auth/me').set(bearer(u.token)).send({ hourlyRate: 50 }).expect(200);
    const client = (await api().post('/api/prospects').set(bearer(u.token)).send({ name: 'Client' }).expect(201)).body;
    const task = (await api().post('/api/tasks').set(bearer(u.token)).send({ title: 'Build', prospectId: client.id }).expect(201)).body;
    await api().post('/api/time-entries').set(bearer(u.token)).send({ taskId: task.id, startedAt: '2026-11-03T09:00:00Z', endedAt: '2026-11-03T11:00:00Z' }).expect(201);
    // The task moves into a project with its own rate after the time was logged.
    const project = (await api().post('/api/projects').set(bearer(u.token)).send({ name: 'Rebuild', hourlyRate: 120, prospectId: client.id }).expect(201)).body;
    await api().patch(`/api/tasks/${task.id}`).set(bearer(u.token)).send({ projectId: project.id }).expect(200);

    const unbilled = (await api().get(`/api/invoices/unbilled?prospectId=${client.id}`).set(bearer(u.token)).expect(200)).body;
    expect(unbilled.amount).toBe(240);
    const sheet = (await api().get('/api/reports/timesheet?from=2026-11-03&to=2026-11-03').set(bearer(u.token)).expect(200)).body;
    expect(sheet.totals.amount).toBe(240);
    const inv = (await api().post('/api/invoices').set(bearer(u.token)).send({ prospectId: client.id, includeUnbilledTime: true, taxRate: 0 }).expect(201)).body;
    expect(inv.items[0]).toMatchObject({ unitPrice: 120, amount: 240 });
  });

  it('"due this week" runs from today to Sunday, not a rolling seven days', async () => {
    const u = await registerUser(app, { timezone: 'UTC' });
    const today = new Date().toISOString().slice(0, 10);
    const add = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
    const weekday = ((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7) + 1; // ISO 1..7
    const sunday = add(7 - weekday);
    const nextMonday = add(8 - weekday);
    for (const [title, dueDate] of [['Sunday', sunday], ['Next Monday', nextMonday], ['Today', today]]) {
      await api().post('/api/tasks').set(bearer(u.token)).send({ title, dueDate }).expect(201);
    }
    const res = (await api().get('/api/tasks?due=week').set(bearer(u.token)).expect(200)).body as { title: string }[];
    const titles = res.map((t) => t.title).sort();
    expect(titles).toEqual(['Sunday', 'Today']);
    expect(titles).not.toContain('Next Monday');
  });

  it('keeps a monthly task without a due date on its day of the month', async () => {
    const u = await registerUser(app, { timezone: 'UTC' });
    const t = (await api().post('/api/tasks').set(bearer(u.token)).send({ title: 'Invoice run', recurrence: { freq: 'monthly' } }).expect(201)).body;
    expect(t.recurrence.monthDay).toBeNull();
    const done = (await api().patch(`/api/tasks/${t.id}`).set(bearer(u.token)).send({ status: 'done' }).expect(200)).body;
    const next = (await api().get(`/api/tasks/${done.nextOccurrence.id}`).set(bearer(u.token)).expect(200)).body;
    const todayDay = Number(new Date().toISOString().slice(8, 10));
    expect(next.recurrence.monthDay).toBe(todayDay);
  });

  it('imports UTC timestamps as the user\'s local day and dot-grouped amounts as thousands', async () => {
    const u = await registerUser(app, { timezone: 'Asia/Kolkata' });
    const csv = 'Name,Value,Close date\r\nAda,"€ 1.250.000",2026-12-16T22:30:00Z\r\nBo,(500),2026-12-20\r\n';
    const preview = (await api().post('/api/import/prospects/preview').set(bearer(u.token)).send({ csv }).expect(200)).body;
    expect(preview.rows[0].data).toMatchObject({ name: 'Ada', value: 1250000, expectedCloseDate: '2026-12-17' });
    expect(preview.rows[1].data.value).toBeUndefined();
    expect(preview.rows[1].warnings).toEqual(['Value “(500)” is negative; left empty']);
  });
});

