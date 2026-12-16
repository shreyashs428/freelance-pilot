import { App, bearer, createApp, http, registerUser, TestUser } from './helpers';
import { addDays, localClock } from '../src/common/utils/time';

describe('Dashboard & search (e2e)', () => {
  let app: App;
  let u: TestUser;
  const api = () => http(app);
  const clock = localClock('UTC');
  const at = (hours: number) => new Date(clock.startOfToday.getTime() + hours * 3_600_000).toISOString();

  beforeAll(async () => {
    app = await createApp();
    u = await registerUser(app);
    const post = (path: string, body: object) => api().post(path).set(bearer(u.token)).send(body).expect(201).then((r) => r.body);
    // tasks
    await post('/api/tasks', { title: 'Overdue report', dueDate: addDays(clock.today, -1), priority: 'urgent' });
    await post('/api/tasks', { title: 'Today call prep', dueDate: clock.today });
    await post('/api/tasks', { title: 'Finished thing', status: 'done' });
    await post('/api/tasks', { title: 'Someday', dueDate: addDays(clock.today, 20) });
    // prospects
    await post('/api/prospects', { name: 'Lead Larry', value: 1000 });
    await post('/api/prospects', { name: 'Proposal Paula', stage: 'proposal', value: 4000 });
    const w = await post('/api/prospects', { name: 'Winner Wanda', value: 5000, stage: 'negotiation' });
    const l = await post('/api/prospects', { name: 'Lost Lou', value: 2000 });
    await api().patch(`/api/prospects/${w.id}`).set(bearer(u.token)).send({ stage: 'won' }).expect(200);
    await api().patch(`/api/prospects/${l.id}`).set(bearer(u.token)).send({ stage: 'lost' }).expect(200);
    // follow-ups
    await post('/api/follow-ups', { prospectId: w.id, title: 'overdue fu', dueAt: new Date(Date.now() - 2 * 86_400_000).toISOString() });
    await post('/api/follow-ups', { prospectId: w.id, title: 'today fu', dueAt: new Date(clock.startOfTomorrow.getTime() - 30_000).toISOString() });
    await post('/api/follow-ups', { prospectId: w.id, title: 'upcoming fu', dueAt: new Date(Date.now() + 3 * 86_400_000).toISOString() });
    // time (today, local): 60 billable min at the project rate 120, 30 billable at the user rate 50, 30 non-billable
    const project = await post('/api/projects', { name: 'Rate project', hourlyRate: 120 });
    await post('/api/time-entries', { projectId: project.id, startedAt: at(1), endedAt: at(2) });
    await post('/api/time-entries', { startedAt: at(3), endedAt: at(3.5) });
    await post('/api/time-entries', { startedAt: at(4), endedAt: at(4.5), billable: false });
  });
  afterAll(async () => app.close());

  it('returns the contract shape with correct numbers', async () => {
    const { body: d } = await api().get('/api/dashboard').set(bearer(u.token)).expect(200);
    expect(d.tasks).toEqual({ total: 4, open: 3, dueToday: 1, overdue: 1, completedThisWeek: 1 });
    expect(d.prospects).toMatchObject({ total: 4, active: 2, won: 1, lost: 1, pipelineValue: 5000, weightedValue: 2500, winRate: 50 });
    expect(d.prospects.byStage.map((s: { stage: string }) => s.stage)).toEqual(['lead', 'contacted', 'qualified', 'proposal', 'negotiation', 'won', 'lost']);
    expect(d.prospects.byStage.find((s: { stage: string }) => s.stage === 'proposal')).toEqual({ stage: 'proposal', count: 1, value: 4000 });
    expect(d.followUps.dueToday).toBe(1);
    expect(d.followUps.overdue).toBe(1);
    expect(d.followUps.upcoming.map((f: { title: string }) => f.title)).toEqual(['overdue fu', 'today fu', 'upcoming fu']);
    expect(d.followUps.upcoming[0].prospectName).toBe('Winner Wanda');
    expect(d.time).toMatchObject({ minutesThisWeek: 120, billableMinutesThisWeek: 90, earningsThisWeek: 145 });
    expect(d.time.byDay).toHaveLength(7);
    expect(d.time.byDay[6]).toEqual({ date: clock.today, minutes: 120 });
    expect(d.time.byDay[0].date).toBe(addDays(clock.today, -6));
    expect(d.revenue.wonThisMonth).toBe(5000);
    expect(d.revenue.wonByMonth).toHaveLength(6);
    expect(d.revenue.wonByMonth[5]).toEqual({ month: clock.month, value: 5000 });
    expect(d.revenue.wonByMonth[0].value).toBe(0);
    expect(d.todayTasks.map((t: { title: string }) => t.title)).toEqual(['Overdue report', 'Today call prep']);
    expect(d.recentActivity).toHaveLength(2);
    expect(d.recentActivity[0]).toMatchObject({ type: 'stage_change', prospectName: expect.any(String) });
  });

  it('returns zeros for a new user', async () => {
    const v = await registerUser(app);
    const { body: d } = await api().get('/api/dashboard').set(bearer(v.token)).expect(200);
    expect(d.tasks).toEqual({ total: 0, open: 0, dueToday: 0, overdue: 0, completedThisWeek: 0 });
    expect(d.prospects.winRate).toBeNull(); // no deal closed yet (round 8: was a misleading 0)
    expect(d.time.byDay.every((x: { minutes: number }) => x.minutes === 0)).toBe(true);
    expect(d.revenue.wonByMonth.every((x: { value: number }) => x.value === 0)).toBe(true);
    expect(d.todayTasks).toEqual([]);
    expect(d.recentActivity).toEqual([]);
  });

  it('searches tasks, prospects and projects case-insensitively', async () => {
    const res = await api().get('/api/search?q=RATE').set(bearer(u.token)).expect(200);
    expect(res.body.projects.map((p: { name: string }) => p.name)).toEqual(['Rate project']);
    expect(res.body.tasks).toEqual([]);
    const p = await api().get('/api/search?q=paula').set(bearer(u.token)).expect(200);
    expect(p.body.prospects.map((x: { name: string }) => x.name)).toEqual(['Proposal Paula']);
    expect(p.body.prospects[0].score).toEqual(expect.any(Number));
    const t = await api().get('/api/search?q=call').set(bearer(u.token)).expect(200);
    expect(t.body.tasks.map((x: { title: string }) => x.title)).toEqual(['Today call prep']);
  });

  it('caps search results at 5 per type and escapes LIKE wildcards', async () => {
    for (let i = 0; i < 7; i++) await api().post('/api/tasks').set(bearer(u.token)).send({ title: `Bulk item ${i}` }).expect(201);
    const res = await api().get('/api/search?q=bulk').set(bearer(u.token)).expect(200);
    expect(res.body.tasks).toHaveLength(5);
    const wild = await api().get('/api/search?q=%25').set(bearer(u.token)).expect(200);
    expect(wild.body.tasks).toEqual([]);
    await api().get('/api/search').set(bearer(u.token)).expect((r) => expect([200, 400]).toContain(r.status));
  });
});
