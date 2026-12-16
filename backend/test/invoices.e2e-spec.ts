import { localClock, addDays } from '../src/common/utils/time';
import { App, bearer, createApp, http, registerUser, TestUser } from './helpers';

describe('Invoices (e2e)', () => {
  let app: App;
  let u: TestUser;
  const api = () => http(app);
  const iso = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();
  const MIN = 60_000;
  const H = 60 * MIN;

  beforeAll(async () => {
    app = await createApp();
    u = await registerUser(app, { timezone: 'Europe/Berlin' });
    await api().patch('/api/auth/me').set(bearer(u.token)).send({ hourlyRate: 80, businessName: '  Studio North ', paymentTermsDays: 30, defaultTaxRate: 10 }).expect(200);
  });
  afterAll(async () => app.close());

  async function setupClient(token = u.token) {
    const prospect = (await api().post('/api/prospects').set(bearer(token)).send({ name: 'Dana Ortiz', company: 'Northwind', email: 'dana@northwind.test', stage: 'won', value: 9000 }).expect(201)).body;
    const project = (await api().post('/api/projects').set(bearer(token)).send({ name: 'Retainer', prospectId: prospect.id, hourlyRate: 100 }).expect(201)).body;
    const task = (await api().post('/api/tasks').set(bearer(token)).send({ title: 'Route optimiser', projectId: project.id }).expect(201)).body;
    const e1 = (await api().post('/api/time-entries').set(bearer(token)).send({ taskId: task.id, startedAt: iso(5 * H), endedAt: iso(3.5 * H) }).expect(201)).body;
    const e2 = (await api().post('/api/time-entries').set(bearer(token)).send({ projectId: project.id, description: 'Weekly sync', startedAt: iso(3 * H), endedAt: iso(2.5 * H) }).expect(201)).body;
    const nonBillable = (await api().post('/api/time-entries').set(bearer(token)).send({ projectId: project.id, billable: false, startedAt: iso(2 * H), endedAt: iso(1 * H) }).expect(201)).body;
    return { prospect, project, task, e1, e2, nonBillable };
  }

  it('exposes the billing profile on /auth/me', async () => {
    const me = await api().get('/api/auth/me').set(bearer(u.token)).expect(200);
    expect(me.body).toMatchObject({ businessName: 'Studio North', paymentTermsDays: 30, defaultTaxRate: 10, businessAddress: null, paymentInstructions: null, taxId: null });
    await api().patch('/api/auth/me').set(bearer(u.token)).send({ defaultTaxRate: 101 }).expect(400);
    await api().patch('/api/auth/me').set(bearer(u.token)).send({ paymentTermsDays: 1.5 }).expect(400);
  });

  it('reports unbilled billable time grouped by project, at the project rate', async () => {
    const { project, prospect } = await setupClient();
    const res = await api().get(`/api/invoices/unbilled?projectId=${project.id}`).set(bearer(u.token)).expect(200);
    expect(res.body).toMatchObject({ minutes: 120, amount: 200, entryCount: 2 });
    expect(res.body.groups).toEqual([expect.objectContaining({ projectId: project.id, projectName: 'Retainer', prospectId: prospect.id, prospectName: 'Northwind', minutes: 120, amount: 200, rate: 100 })]);
    expect(res.body.entries).toHaveLength(2);
    expect(res.body.entries[0]).toMatchObject({ rate: 100, invoiceId: null });
    const lean = await api().get(`/api/invoices/unbilled?projectId=${project.id}&entries=false`).set(bearer(u.token)).expect(200);
    expect(lean.body.entries).toBeUndefined();
    await api().get('/api/invoices/unbilled?projectId=00000000-0000-4000-8000-000000000000').set(bearer(u.token)).expect(404);
  });

  it('creates a draft from unbilled time + fixed items, numbers it, applies defaults and locks the entries', async () => {
    const { project, prospect, e1, e2, nonBillable } = await setupClient();
    const res = await api()
      .post('/api/invoices')
      .set(bearer(u.token))
      .send({ projectId: project.id, includeUnbilledTime: true, items: [{ description: 'Hosting', quantity: 1, unitPrice: 50 }], discount: 25 })
      .expect(201);
    const inv = res.body;
    const clock = localClock('Europe/Berlin');
    expect(inv.number).toMatch(new RegExp(`^INV-${clock.today.slice(0, 4)}-\\d{4}$`));
    expect(inv).toMatchObject({
      status: 'draft',
      prospectId: prospect.id,
      projectId: project.id,
      projectName: 'Retainer',
      clientName: 'Dana Ortiz',
      clientCompany: 'Northwind',
      clientEmail: 'dana@northwind.test',
      issueDate: clock.today,
      dueDate: addDays(clock.today, 30),
      currency: 'USD',
      taxRate: 10,
      subtotal: 250,
      discount: 25,
      taxAmount: 22.5,
      total: 247.5,
      amountDue: 247.5,
      itemCount: 3,
      billedMinutes: 120,
    });
    expect(inv.items.map((i: { description: string; source: string; quantity: number; amount: number }) => [i.description, i.source, i.quantity, i.amount])).toEqual([
      ['Route optimiser', 'time', 1.5, 150],
      ['Retainer: Weekly sync', 'time', 0.5, 50],
      ['Hosting', 'manual', 1, 50],
    ]);
    expect(inv.from).toMatchObject({ businessName: 'Studio North', email: u.user.email });
    expect(inv.timeEntries.map((e: { id: string }) => e.id).sort()).toEqual([e1.id, e2.id].sort());

    // Entries are now billed: shown with the invoice number, excluded from unbilled, locked.
    const entries = (await api().get(`/api/time-entries?projectId=${project.id}`).set(bearer(u.token)).expect(200)).body;
    expect(entries.find((e: { id: string }) => e.id === e1.id)).toMatchObject({ invoiceId: inv.id, invoiceNumber: inv.number });
    expect(entries.find((e: { id: string }) => e.id === nonBillable.id).invoiceId).toBeNull();
    expect((await api().get(`/api/invoices/unbilled?projectId=${project.id}`).set(bearer(u.token))).body.minutes).toBe(0);
    const locked = await api().patch(`/api/time-entries/${e1.id}`).set(bearer(u.token)).send({ billable: false }).expect(409);
    expect(locked.body.message).toContain(inv.number);
    await api().delete(`/api/time-entries/${e1.id}`).set(bearer(u.token)).expect(409);
    await api().patch(`/api/time-entries/${e1.id}`).set(bearer(u.token)).send({ description: 'Route optimiser v2' }).expect(200);

    // Billing the same entry twice is refused.
    const twice = await api().post('/api/invoices').set(bearer(u.token)).send({ clientName: 'X', timeEntryIds: [e1.id] }).expect(409);
    expect(twice.body.message).toMatch(/already invoiced/);
    const next = await api().post('/api/invoices').set(bearer(u.token)).send({ clientName: 'Walk-in client', items: [{ description: 'Workshop', quantity: 2, unitPrice: 300 }], taxRate: 0 }).expect(201);
    expect(Number(next.body.number.slice(-4))).toBe(Number(inv.number.slice(-4)) + 1);
    expect(next.body).toMatchObject({ prospectId: null, clientName: 'Walk-in client', total: 600 });
  });

  it('validates input', async () => {
    await api().post('/api/invoices').set(bearer(u.token)).send({ items: [{ description: 'x', quantity: 1, unitPrice: 1 }] }).expect(400); // no client
    await api().post('/api/invoices').set(bearer(u.token)).send({ clientName: 'A' }).expect(400); // no lines
    await api().post('/api/invoices').set(bearer(u.token)).send({ clientName: 'A', includeUnbilledTime: true }).expect(400); // no scope
    await api().post('/api/invoices').set(bearer(u.token)).send({ clientName: 'A', items: [{ description: 'x', quantity: 1, unitPrice: 10 }], discount: 11 }).expect(400);
    await api().post('/api/invoices').set(bearer(u.token)).send({ clientName: 'A', items: [{ description: 'x', quantity: -1, unitPrice: 10 }] }).expect(400);
    await api().post('/api/invoices').set(bearer(u.token)).send({ clientName: 'A', items: [{ description: 'x', quantity: 1, unitPrice: 10 }], issueDate: '2026-05-10', dueDate: '2026-05-01' }).expect(400);
    await api().post('/api/invoices').set(bearer(u.token)).send({ clientName: 'A', items: [{ description: 'x', quantity: 1, unitPrice: 10 }], clientEmail: 'nope' }).expect(400);
    await api().get('/api/invoices?status=late').set(bearer(u.token)).expect(400);
  });

  it('edits drafts (items replace, removed time lines release entries) and walks the status lifecycle', async () => {
    const { project, e1, e2 } = await setupClient();
    const inv = (await api().post('/api/invoices').set(bearer(u.token)).send({ projectId: project.id, includeUnbilledTime: true, taxRate: 0 }).expect(201)).body;
    const [taskLine] = inv.items;
    const edited = await api()
      .patch(`/api/invoices/${inv.id}`)
      .set(bearer(u.token))
      .send({ items: [{ id: taskLine.id, description: 'Route optimisation', quantity: 2, unitPrice: 100 }, { description: 'Setup fee', quantity: 1, unitPrice: 99.5 }], notes: 'Thanks!' })
      .expect(200);
    expect(edited.body.items.map((i: { description: string; source: string; amount: number }) => [i.description, i.source, i.amount])).toEqual([
      ['Route optimisation', 'time', 200],
      ['Setup fee', 'manual', 99.5],
    ]);
    expect(edited.body).toMatchObject({ total: 299.5, notes: 'Thanks!' });
    expect(edited.body.timeEntries.map((e: { id: string }) => e.id)).toEqual([e1.id]);
    const released = (await api().get(`/api/invoices/unbilled?projectId=${project.id}`).set(bearer(u.token))).body;
    expect(released.entries.map((e: { id: string }) => e.id)).toEqual([e2.id]);
    await api().patch(`/api/invoices/${inv.id}`).set(bearer(u.token)).send({ items: [{ id: '00000000-0000-4000-8000-000000000000', description: 'x', quantity: 1, unitPrice: 1 }] }).expect(400);

    // draft -> sent
    const sent = (await api().patch(`/api/invoices/${inv.id}`).set(bearer(u.token)).send({ status: 'sent' }).expect(200)).body;
    expect(sent.status).toBe('sent');
    expect(sent.sentAt).toMatch(/Z$/);
    // Content is frozen once sent; the due date may still move.
    const frozen = await api().patch(`/api/invoices/${inv.id}`).set(bearer(u.token)).send({ taxRate: 5 }).expect(409);
    expect(frozen.body.message).toMatch(/draft/);
    await api().delete(`/api/invoices/${inv.id}`).set(bearer(u.token)).expect(409);
    const clock = localClock('Europe/Berlin');
    const late = (await api().patch(`/api/invoices/${inv.id}`).set(bearer(u.token)).send({ issueDate: addDays(clock.today, -40), dueDate: addDays(clock.today, -10), status: 'draft' }).expect(200)).body;
    expect(late.status).toBe('draft');
    const overdue = (await api().patch(`/api/invoices/${inv.id}`).set(bearer(u.token)).send({ status: 'sent' }).expect(200)).body;
    expect(overdue).toMatchObject({ status: 'overdue', daysOverdue: 10 });
    const lists = await Promise.all(['overdue', 'outstanding', 'sent', 'draft'].map((s) => api().get(`/api/invoices?status=${s}`).set(bearer(u.token)).expect(200)));
    const ids = lists.map((l) => l.body.map((x: { id: string }) => x.id));
    expect(ids[0]).toContain(inv.id);
    expect(ids[1]).toContain(inv.id);
    expect(ids[2]).not.toContain(inv.id);
    expect(ids[3]).not.toContain(inv.id);

    // sent -> paid with an explicit date; paid -> sent (undo); invalid transitions
    const paidAt = new Date(Date.now() - 2 * H).toISOString();
    const paid = (await api().patch(`/api/invoices/${inv.id}`).set(bearer(u.token)).send({ status: 'paid', paidAt }).expect(200)).body;
    expect(paid).toMatchObject({ status: 'paid', paidAt, amountDue: 0, daysOverdue: 0 });
    await api().patch(`/api/invoices/${inv.id}`).set(bearer(u.token)).send({ status: 'draft' }).expect(409);
    await api().patch(`/api/invoices/${inv.id}`).set(bearer(u.token)).send({ paidAt: new Date(Date.now() + 3 * H).toISOString() }).expect(400);
    const undone = (await api().patch(`/api/invoices/${inv.id}`).set(bearer(u.token)).send({ status: 'sent' }).expect(200)).body;
    expect(undone.paidAt).toBeNull();
    await api().patch(`/api/invoices/${inv.id}`).set(bearer(u.token)).send({ status: 'sent', paidAt }).expect(400);
  });

  it('deleting a draft releases its time; deleting the client keeps the invoice snapshot', async () => {
    const { project, prospect } = await setupClient();
    const draft = (await api().post('/api/invoices').set(bearer(u.token)).send({ prospectId: prospect.id, includeUnbilledTime: true }).expect(201)).body;
    expect(draft.billedMinutes).toBe(120);
    await api().delete(`/api/invoices/${draft.id}`).set(bearer(u.token)).expect(200, { ok: true });
    await api().get(`/api/invoices/${draft.id}`).set(bearer(u.token)).expect(404);
    expect((await api().get(`/api/invoices/unbilled?projectId=${project.id}`).set(bearer(u.token))).body.minutes).toBe(120);

    const kept = (await api().post('/api/invoices').set(bearer(u.token)).send({ prospectId: prospect.id, items: [{ description: 'Audit', quantity: 1, unitPrice: 500 }] }).expect(201)).body;
    await api().delete(`/api/prospects/${prospect.id}`).set(bearer(u.token)).expect(200);
    await api().delete(`/api/projects/${project.id}`).set(bearer(u.token)).expect(200);
    const after = (await api().get(`/api/invoices/${kept.id}`).set(bearer(u.token)).expect(200)).body;
    expect(after).toMatchObject({ prospectId: null, clientName: 'Dana Ortiz', clientCompany: 'Northwind', total: 550 });
  });

  it('summarises receivables by client and feeds the dashboard', async () => {
    const v = await registerUser(app);
    const { prospect } = await setupClient(v.token);
    const clock = localClock('UTC');
    const mk = (body: Record<string, unknown>) => api().post('/api/invoices').set(bearer(v.token)).send({ prospectId: prospect.id, ...body }).expect(201);
    const overdue = (await mk({ items: [{ description: 'Phase 1', quantity: 1, unitPrice: 1000 }], issueDate: addDays(clock.today, -30), dueDate: addDays(clock.today, -5) })).body;
    const open = (await mk({ items: [{ description: 'Phase 2', quantity: 1, unitPrice: 400 }] })).body;
    const paid = (await mk({ items: [{ description: 'Kickoff', quantity: 1, unitPrice: 250 }] })).body;
    await mk({ items: [{ description: 'Draft only', quantity: 1, unitPrice: 999 }] });
    await api().patch(`/api/invoices/${overdue.id}`).set(bearer(v.token)).send({ status: 'sent' }).expect(200);
    await api().patch(`/api/invoices/${open.id}`).set(bearer(v.token)).send({ status: 'sent' }).expect(200);
    await api().patch(`/api/invoices/${paid.id}`).set(bearer(v.token)).send({ status: 'paid' }).expect(200);

    const s = (await api().get('/api/invoices/summary').set(bearer(v.token)).expect(200)).body;
    expect(s).toMatchObject({ outstanding: 1400, outstandingCount: 2, overdue: 1000, overdueCount: 1, draftCount: 1, draftTotal: 999, paidThisMonth: 250 });
    expect(s.unbilled).toEqual({ minutes: 120, amount: 200, entryCount: 2 });
    expect(s.paidByMonth).toHaveLength(6);
    expect(s.paidByMonth[5]).toEqual({ month: clock.month, value: 250 });
    expect(s.byClient).toEqual([expect.objectContaining({ prospectId: prospect.id, clientName: 'Dana Ortiz', outstanding: 1400, overdue: 1000, invoiceCount: 2, maxDaysOverdue: 5 })]);

    const d = (await api().get('/api/dashboard').set(bearer(v.token)).expect(200)).body;
    expect(d.invoices).toEqual({ outstanding: 1400, outstandingCount: 2, overdue: 1000, overdueCount: 1, paidThisMonth: 250, draftCount: 1, unbilledAmount: 200, unbilledMinutes: 120 });
    expect(d.revenue.paidByMonth[5].value).toBe(250);

    const search = await api().get('/api/invoices?q=northwind').set(bearer(v.token)).expect(200);
    expect(search.body).toHaveLength(4);
  });

  it('keeps invoices private to their owner', async () => {
    const v = await registerUser(app);
    const mine = (await api().post('/api/invoices').set(bearer(u.token)).send({ clientName: 'Private', items: [{ description: 'x', quantity: 1, unitPrice: 1 }] }).expect(201)).body;
    await api().get(`/api/invoices/${mine.id}`).set(bearer(v.token)).expect(404);
    await api().patch(`/api/invoices/${mine.id}`).set(bearer(v.token)).send({ status: 'sent' }).expect(404);
    await api().delete(`/api/invoices/${mine.id}`).set(bearer(v.token)).expect(404);
    const empty = await api().get('/api/invoices').set(bearer(v.token)).expect(200);
    expect(empty.body).toEqual([]);
    expect(empty.headers['cache-control']).toBe('no-store');
    const { e1 } = await setupClient();
    await api().post('/api/invoices').set(bearer(v.token)).send({ clientName: 'Steal', timeEntryIds: [e1.id] }).expect(404);
  });
});
