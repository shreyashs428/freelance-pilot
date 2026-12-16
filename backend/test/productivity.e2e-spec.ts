import { addDays, isoWeekday, localDate } from '../src/common/utils/time';
import { App, bearer, createApp, http, registerUser, TestUser } from './helpers';

describe('Daily productivity (e2e): recurring tasks, bulk, calendar, notifications, saved views', () => {
  let app: App;
  let u: TestUser;
  let other: TestUser;
  const today = localDate(new Date(), 'UTC');
  const auth = () => bearer(u.token);
  const post = (path: string, body: object, who = u) => http(app).post(`/api/${path}`).set(bearer(who.token)).send(body);
  const patch = (path: string, body: object) => http(app).patch(`/api/${path}`).set(auth()).send(body);
  const get = (path: string, who = u) => http(app).get(`/api/${path}`).set(bearer(who.token));

  beforeAll(async () => {
    app = await createApp();
    u = await registerUser(app);
    other = await registerUser(app);
  });
  afterAll(async () => app.close());

  describe('recurring tasks', () => {
    it('validates rules', async () => {
      const bad = await post('tasks', { title: 'x', recurrence: { freq: 'hourly', interval: 0, weekdays: [8] } }).expect(400);
      expect(bad.body.message.join(' ')).toMatch(/freq/);
      await post('tasks', { title: 'x', dueDate: today, recurrence: { freq: 'daily', until: addDays(today, -1) } }).expect(400);
      const parent = await post('tasks', { title: 'Parent' }).expect(201);
      await post('tasks', { title: 'Sub', parentId: parent.body.id, recurrence: { freq: 'daily' } }).expect(400);
    });

    it('stores a normalised rule and describes it', async () => {
      const res = await post('tasks', { title: 'Monthly report', dueDate: '2027-01-31', recurrence: { freq: 'monthly' } }).expect(201);
      expect(res.body.recurrence).toEqual({ freq: 'monthly', interval: 1, weekdays: [], monthDay: 31, until: null });
      expect(res.body.recurrenceLabel).toBe('Monthly on day 31');
      expect(res.body.nextOccurrence).toBeNull();
      const cleared = await patch(`tasks/${res.body.id}`, { recurrence: null }).expect(200);
      expect(cleared.body).toMatchObject({ recurrence: null, recurrenceLabel: null });
    });

    it('creates the next occurrence (with a fresh checklist) when completed, once', async () => {
      const t = await post('tasks', { title: 'Weekly review', dueDate: today, priority: 'high', tags: ['routine'], recurrence: { freq: 'weekly' } }).expect(201);
      await post('tasks', { title: 'Inbox zero', parentId: t.body.id }).expect(201);
      const sub2 = await post('tasks', { title: 'Plan week', parentId: t.body.id }).expect(201);
      await patch(`tasks/${sub2.body.id}`, { status: 'done' }).expect(200);

      const done = await patch(`tasks/${t.body.id}`, { status: 'done' }).expect(200);
      expect(done.body.nextOccurrence).toEqual({ id: expect.any(String), dueDate: addDays(today, 7) });
      const next = await get(`tasks/${done.body.nextOccurrence.id}`).expect(200);
      expect(next.body).toMatchObject({ title: 'Weekly review', status: 'todo', priority: 'high', tags: ['routine'], dueDate: addDays(today, 7), recurrenceLabel: 'Weekly', completedAt: null });
      expect(next.body.subtasks.map((s: any) => [s.title, s.status])).toEqual([['Inbox zero', 'todo'], ['Plan week', 'todo']]);

      // Reopening and completing again keeps the same next occurrence once it has been touched.
      await patch(`tasks/${next.body.id}`, { priority: 'urgent' }).expect(200);
      await patch(`tasks/${t.body.id}`, { status: 'todo' }).expect(200);
      const again = await patch(`tasks/${t.body.id}`, { status: 'done' }).expect(200);
      expect(again.body.nextOccurrence.id).toBe(next.body.id);
    });

    it('undoing a completion removes the untouched occurrence', async () => {
      const t = await post('tasks', { title: 'Daily standup notes', dueDate: today, recurrence: { freq: 'daily' } }).expect(201);
      const done = await patch(`tasks/${t.body.id}`, { status: 'done' }).expect(200);
      const nextId = done.body.nextOccurrence.id;
      const undone = await patch(`tasks/${t.body.id}`, { status: 'todo' }).expect(200);
      expect(undone.body.nextOccurrence).toBeNull();
      await get(`tasks/${nextId}`).expect(404);
    });

    it('skips past occurrences and stops at the end date', async () => {
      const late = await post('tasks', { title: 'Late daily', dueDate: addDays(today, -5), recurrence: { freq: 'daily' } }).expect(201);
      const done = await patch(`tasks/${late.body.id}`, { status: 'done' }).expect(200);
      expect(done.body.nextOccurrence.dueDate).toBe(addDays(today, 1));
      const last = await post('tasks', { title: 'Last one', dueDate: today, recurrence: { freq: 'weekly', until: addDays(today, 3) } }).expect(201);
      const fin = await patch(`tasks/${last.body.id}`, { status: 'done' }).expect(200);
      expect(fin.body.nextOccurrence).toBeNull();
    });

    it('also repeats when completed by dragging on the board, and filters by recurring/tag', async () => {
      const t = await post('tasks', { title: 'Board routine', dueDate: today, tags: ['Ops'], recurrence: { freq: 'weekly', weekdays: [isoWeekday(today)] } }).expect(201);
      await post('tasks/reorder', { items: [{ id: t.body.id, status: 'done', position: 0 }] }).expect(200);
      const after = await get(`tasks/${t.body.id}`).expect(200);
      expect(after.body.nextOccurrence.dueDate).toBe(addDays(today, 7));
      const recurring = await get('tasks?recurring=true&includeDone=false').expect(200);
      expect(recurring.body.every((x: any) => x.recurrence)).toBe(true);
      expect(recurring.body.map((x: any) => x.id)).toContain(after.body.nextOccurrence.id);
      const tagged = await get('tasks?tag=ops').expect(200);
      expect(tagged.body.map((x: any) => x.title)).toEqual(['Board routine', 'Board routine']);
    });

    it('deleting the next occurrence lets a re-completion create a new one', async () => {
      const t = await post('tasks', { title: 'Retry routine', dueDate: today, recurrence: { freq: 'daily' } }).expect(201);
      const done = await patch(`tasks/${t.body.id}`, { status: 'done' }).expect(200);
      await http(app).delete(`/api/tasks/${done.body.nextOccurrence.id}`).set(auth()).expect(200);
      const reread = await get(`tasks/${t.body.id}`).expect(200);
      expect(reread.body.nextOccurrence).toBeNull();
      await patch(`tasks/${t.body.id}`, { status: 'todo' }).expect(200);
      const again = await patch(`tasks/${t.body.id}`, { status: 'done' }).expect(200);
      expect(again.body.nextOccurrence).not.toBeNull();
    });
  });

  describe('bulk task actions', () => {
    it('updates many tasks in one transaction and repeats recurring ones', async () => {
      const a = await post('tasks', { title: 'Bulk A', tags: ['x'] }).expect(201);
      const b = await post('tasks', { title: 'Bulk B', dueDate: today, recurrence: { freq: 'daily' } }).expect(201);
      const res = await post('tasks/bulk', { ids: [a.body.id, b.body.id], action: 'update', patch: { status: 'done', addTags: ['bulk'] } }).expect(200);
      expect(res.body).toMatchObject({ ok: true, updated: 2, deleted: 0, spawned: 1 });
      expect(res.body.tasks.map((t: any) => [t.title, t.status, t.tags])).toEqual([['Bulk A', 'done', ['x', 'bulk']], ['Bulk B', 'done', ['bulk']]]);
      const due = await post('tasks/bulk', { ids: [a.body.id], action: 'update', patch: { dueDate: addDays(today, 2), priority: 'urgent' } }).expect(200);
      expect(due.body.tasks[0]).toMatchObject({ dueDate: addDays(today, 2), priority: 'urgent' });
    });

    it('validates, is all-or-nothing on ownership, and deletes with subtasks', async () => {
      const mine = await post('tasks', { title: 'Mine' }).expect(201);
      const sub = await post('tasks', { title: 'Mine sub', parentId: mine.body.id }).expect(201);
      const theirs = await post('tasks', { title: 'Theirs' }, other).expect(201);
      await post('tasks/bulk', { ids: [mine.body.id], action: 'update', patch: {} }).expect(400);
      await post('tasks/bulk', { ids: [], action: 'delete' }).expect(400);
      await post('tasks/bulk', { ids: [mine.body.id, theirs.body.id], action: 'delete' }).expect(404);
      await get(`tasks/${mine.body.id}`).expect(200);
      const del = await post('tasks/bulk', { ids: [mine.body.id], action: 'delete' }).expect(200);
      expect(del.body).toMatchObject({ deleted: 2 });
      await get(`tasks/${sub.body.id}`).expect(404);
      await get(`tasks/${theirs.body.id}`, other).expect(200);
    });
  });

  describe('calendar', () => {
    let prospectId: string;
    let followUpId: string;
    let invoiceId: string;
    let taskId: string;

    beforeAll(async () => {
      const p = await post('prospects', { name: 'Cal Client', company: 'CalCo' }).expect(201);
      prospectId = p.body.id;
      const f = await post('follow-ups', { prospectId, title: 'Check in', dueAt: `${addDays(today, 1)}T14:30:00.000Z` }).expect(201);
      followUpId = f.body.id;
      const proj = await post('projects', { name: 'Cal Project', dueDate: addDays(today, 3), color: '#123456' }).expect(201);
      const t = await post('tasks', { title: 'Cal task', dueDate: addDays(today, 2), projectId: proj.body.id, recurrence: { freq: 'weekly' } }).expect(201);
      taskId = t.body.id;
      const inv = await post('invoices', { prospectId, issueDate: today, dueDate: addDays(today, 4), items: [{ description: 'Fee', quantity: 1, unitPrice: 500 }] }).expect(201);
      invoiceId = inv.body.id;
    });

    it('lists every dated item in range with display fields', async () => {
      const res = await get(`calendar?from=${today}&to=${addDays(today, 6)}`).expect(200);
      expect(res.body).toMatchObject({ from: today, to: addDays(today, 6), today });
      const byType = Object.fromEntries(res.body.items.filter((i: any) => ['Cal task', 'Check in', 'Cal Project deadline'].includes(i.title) || i.entityId === invoiceId).map((i: any) => [i.type, i]));
      expect(byType.task).toMatchObject({ id: `task:${taskId}`, date: addDays(today, 2), subtitle: 'Cal Project', color: '#123456', recurrence: 'Weekly', movable: true, href: `/tasks?task=${taskId}` });
      expect(byType.follow_up).toMatchObject({ date: addDays(today, 1), time: '14:30', subtitle: 'CalCo', done: false, overdue: false });
      expect(byType.invoice).toMatchObject({ date: addDays(today, 4), amount: 500, movable: true, subtitle: 'CalCo' });
      expect(byType.project).toMatchObject({ date: addDays(today, 3), color: '#123456' });
      const dates = res.body.items.map((i: any) => i.date);
      expect([...dates].sort()).toEqual(dates);
      const onlyTasks = await get(`calendar?from=${today}&to=${addDays(today, 6)}&types=task`).expect(200);
      expect(onlyTasks.body.items.every((i: any) => i.type === 'task')).toBe(true);
    });

    it('validates the range', async () => {
      await get(`calendar?from=${today}&to=${addDays(today, -1)}`).expect(400);
      await get(`calendar?from=${today}&to=${addDays(today, 100)}`).expect(400);
      await get(`calendar?from=${today}&to=${today}&types=meeting`).expect(400);
      await get('calendar').expect(400);
    });

    it('reschedules each kind through its own rules, keeping follow-up times', async () => {
      const t = await post('calendar/reschedule', { type: 'task', id: taskId, date: addDays(today, 5) }).expect(200);
      expect(t.body).toMatchObject({ type: 'task', date: addDays(today, 5) });
      const f = await post('calendar/reschedule', { type: 'follow_up', id: followUpId, date: addDays(today, 6) }).expect(200);
      expect(f.body).toMatchObject({ date: addDays(today, 6), time: '14:30' });
      const followUps = await get(`follow-ups?prospectId=${prospectId}`).expect(200);
      expect(followUps.body[0].dueAt).toBe(`${addDays(today, 6)}T14:30:00.000Z`);
      await post('calendar/reschedule', { type: 'invoice', id: invoiceId, date: addDays(today, -1) }).expect(400); // before issue date
      const inv = await post('calendar/reschedule', { type: 'invoice', id: invoiceId, date: addDays(today, 9) }).expect(200);
      expect(inv.body.date).toBe(addDays(today, 9));
      await patch(`invoices/${invoiceId}`, { status: 'paid' }).expect(200);
      await post('calendar/reschedule', { type: 'invoice', id: invoiceId, date: addDays(today, 10) }).expect(409);
      await post('calendar/reschedule', { type: 'task', id: taskId, date: today }, other).expect(404);
    });
  });

  describe('notifications', () => {
    let n: TestUser;
    beforeAll(async () => {
      n = await registerUser(app);
      await post('tasks', { title: 'Late thing', dueDate: addDays(today, -2) }, n).expect(201);
      await post('tasks', { title: 'Today thing', dueDate: today }, n).expect(201);
      await post('tasks', { title: 'Future thing', dueDate: addDays(today, 3) }, n).expect(201);
      const p = await post('prospects', { name: 'Ping Person' }, n).expect(201);
      await post('follow-ups', { prospectId: p.body.id, title: 'Ping', dueAt: new Date(Date.now() - 3600_000).toISOString() }, n).expect(201);
    });

    it('builds the feed with unread counts', async () => {
      const res = await get('notifications', n).expect(200);
      expect(res.body.unread).toBe(3);
      expect(res.body.items.map((i: any) => i.kind).sort()).toEqual(['follow_up_overdue', 'task_due', 'task_overdue']);
      expect(res.body.items.every((i: any) => i.read === false && i.href && i.id)).toBe(true);
      const other = await get('notifications', u).expect(200);
      expect(other.body.items.some((i: any) => i.title.includes('Late thing'))).toBe(false);
    });

    it('marks read, all read and unread again; ignores unknown ids', async () => {
      const feed = (await get('notifications', n).expect(200)).body;
      const first = feed.items[0].id;
      const one = await post('notifications/read', { ids: [first, 'nope:1'] }, n).expect(200);
      expect(one.body.unread).toBe(2);
      expect(one.body.items[one.body.items.length - 1]).toMatchObject({ id: first, read: true });
      await post('notifications/read', {}, n).expect(400);
      const all = await post('notifications/read', { all: true }, n).expect(200);
      expect(all.body.unread).toBe(0);
      const back = await post('notifications/unread', { ids: [first] }, n).expect(200);
      expect(back.body.unread).toBe(1);
    });

    it('re-notifies when a task is rescheduled and becomes due again', async () => {
      await post('notifications/read', { all: true }, n).expect(200);
      const t = await post('tasks', { title: 'Moves around', dueDate: addDays(today, 1) }, n).expect(201);
      await http(app).patch(`/api/tasks/${t.body.id}`).set(bearer(n.token)).send({ dueDate: today }).expect(200);
      const res = await get('notifications', n).expect(200);
      expect(res.body.unread).toBe(1);
      expect(res.body.items[0]).toMatchObject({ kind: 'task_due', title: 'Due today: Moves around', read: false });
    });
  });

  describe('saved views', () => {
    it('creates, lists, renames, reorders and deletes views per scope', async () => {
      const a = await post('views', { scope: 'tasks', name: 'Urgent', filters: { priority: 'urgent', due: '' } }).expect(201);
      expect(a.body).toMatchObject({ scope: 'tasks', name: 'Urgent', filters: { priority: 'urgent' }, position: 0 });
      const b = await post('views', { scope: 'tasks', name: 'Routines', filters: { recurring: true } }).expect(201);
      expect(b.body.position).toBe(1);
      await post('views', { scope: 'prospects', name: 'Upwork', filters: { source: 'upwork' } }).expect(201);
      await post('views', { scope: 'tasks', name: 'urgent', filters: {} }).expect(409);
      await post('views', { scope: 'tasks', name: 'Bad', filters: { stage: 'won' } }).expect(400);
      await post('views', { scope: 'calendar', name: 'Bad', filters: {} }).expect(400);
      const list = await get('views?scope=tasks').expect(200);
      expect(list.body.map((v: any) => v.name)).toEqual(['Urgent', 'Routines']);
      await patch(`views/${b.body.id}`, { position: -1, name: 'My routines' }).expect(200);
      expect((await get('views?scope=tasks').expect(200)).body.map((v: any) => v.name)).toEqual(['My routines', 'Urgent']);
      await patch(`views/${b.body.id}`, { name: 'Urgent' }).expect(409);
      await http(app).delete(`/api/views/${a.body.id}`).set(bearer(other.token)).expect(404);
      await http(app).delete(`/api/views/${a.body.id}`).set(auth()).expect(200);
      expect((await get('views').expect(200)).body).toHaveLength(2);
      expect((await get('views', other).expect(200)).body).toHaveLength(0);
    });
  });
});
