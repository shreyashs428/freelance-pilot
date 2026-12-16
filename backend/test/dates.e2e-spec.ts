import { addDays, localClock, localDate, localMinutesOfDay } from '../src/common/utils/time';
import { App, bearer, createApp, http, registerUser, TestUser } from './helpers';

/** Round 7 (bug round 2): dates, times and time zones, for positive, half-hour and negative offsets. */
describe('Dates and time zones (e2e)', () => {
  let app: App;
  let kolkata: TestUser;
  let newYork: TestUser;
  let santiago: TestUser;
  const api = () => http(app);
  const prospectFor = async (who: TestUser, name = 'Client') =>
    (await api().post('/api/prospects').set(bearer(who.token)).send({ name }).expect(201)).body.id as string;

  beforeAll(async () => {
    app = await createApp();
    kolkata = await registerUser(app, { timezone: 'Asia/Kolkata' });
    newYork = await registerUser(app, { timezone: 'America/New_York' });
    santiago = await registerUser(app, { timezone: 'America/Santiago' });
  });
  afterAll(async () => app.close());

  describe('timestamps without an offset', () => {
    it('reads follow-up times in the user\'s timezone, a bare date as 09:00 local, and refuses unreadable forms', async () => {
      const prospectId = await prospectFor(kolkata);
      const post = (dueAt: string) => api().post('/api/follow-ups').set(bearer(kolkata.token)).send({ prospectId, title: 'Call', dueAt });
      expect((await post('2026-12-18T14:30').expect(201)).body.dueAt).toBe('2026-12-18T09:00:00.000Z');
      expect((await post('2026-12-18').expect(201)).body.dueAt).toBe('2026-12-18T03:30:00.000Z');
      expect((await post('2026-12-18T14:30:00+01:00').expect(201)).body.dueAt).toBe('2026-12-18T13:30:00.000Z');
      // Valid ISO-8601 for class-validator, but `new Date()` cannot read them: these used to be 500s.
      for (const bad of ['2026-W51-3', '2026-350', '20261218T1430', '2026-12-18T14']) {
        const res = await post(bad).expect(400);
        expect(JSON.stringify(res.body.message)).toMatch(/dueAt/);
      }
      const f = (await post('2026-12-18T10:00Z').expect(201)).body;
      const moved = await api().patch(`/api/follow-ups/${f.id}`).set(bearer(kolkata.token)).send({ dueAt: '2026-12-19T08:15' }).expect(200);
      expect(moved.body.dueAt).toBe('2026-12-19T02:45:00.000Z');
    });

    it('reads manual time entries and activity times in the user\'s timezone', async () => {
      const entry = await api()
        .post('/api/time-entries')
        .set(bearer(kolkata.token))
        .send({ description: 'Design', startedAt: '2026-12-10T09:00', endedAt: '2026-12-10T10:30' })
        .expect(201);
      expect(entry.body).toMatchObject({ startedAt: '2026-12-10T03:30:00.000Z', endedAt: '2026-12-10T05:00:00.000Z', minutes: 90 });
      const listed = await api().get('/api/time-entries?from=2026-12-10&to=2026-12-10').set(bearer(kolkata.token)).expect(200);
      expect(listed.body.map((e: { id: string }) => e.id)).toContain(entry.body.id);
      await api().post('/api/time-entries').set(bearer(kolkata.token)).send({ startedAt: '2026-W50', endedAt: '2026-12-10T10:30' }).expect(400);

      const prospectId = await prospectFor(kolkata, 'Asha');
      const act = await api().post(`/api/prospects/${prospectId}/activities`).set(bearer(kolkata.token)).send({ type: 'call', content: 'Intro call', occurredAt: '2026-12-10' }).expect(201);
      expect(act.body.occurredAt).toBe('2026-12-10T06:30:00.000Z'); // noon in Kolkata
    });

    it('books a payment given as a bare date on that local day (noon), so it counts in the right month', async () => {
      const { month } = localClock('America/New_York');
      const inv = (await api().post('/api/invoices').set(bearer(newYork.token)).send({ clientName: 'Acme', items: [{ description: 'Work', quantity: 1, unitPrice: 500 }], taxRate: 0, issueDate: `${month}-01` }).expect(201)).body;
      await api().patch(`/api/invoices/${inv.id}`).set(bearer(newYork.token)).send({ status: 'sent' }).expect(200);
      const paid = await api().patch(`/api/invoices/${inv.id}`).set(bearer(newYork.token)).send({ status: 'paid', paidAt: `${month}-01` }).expect(200);
      // UTC midnight of the 1st is the evening of the last day of the previous month in New York.
      expect(localDate(paid.body.paidAt, 'America/New_York')).toBe(`${month}-01`);
      const summary = await api().get('/api/invoices/summary').set(bearer(newYork.token)).expect(200);
      expect(summary.body.paidThisMonth).toBe(500);
      // paidAt: null used to be stored as 1970-01-01.
      await api().patch(`/api/invoices/${inv.id}`).set(bearer(newYork.token)).send({ paidAt: null }).expect(400);
    });
  });

  describe('daylight saving time', () => {
    it('reschedules a follow-up onto a day whose midnight does not exist (Santiago) and keeps it on that day', async () => {
      const prospectId = await prospectFor(santiago);
      const f = (await api().post('/api/follow-ups').set(bearer(santiago.token)).send({ prospectId, title: 'Late call', dueAt: '2026-09-01T00:30-04:00' }).expect(201)).body;
      expect(localMinutesOfDay(f.dueAt, 'America/Santiago')).toBe(30);
      // Chile springs forward at 00:00 on 2026-09-06: 00:30 does not exist and becomes 01:30.
      const res = await api().post('/api/calendar/reschedule').set(bearer(santiago.token)).send({ type: 'follow_up', id: f.id, date: '2026-09-06' }).expect(200);
      expect(res.body).toMatchObject({ date: '2026-09-06', time: '01:30' });
      const day = await api().get('/api/calendar?from=2026-09-06&to=2026-09-06').set(bearer(santiago.token)).expect(200);
      expect(day.body.items.map((i: { entityId: string }) => i.entityId)).toContain(f.id);
    });
  });

  describe('week and export boundaries', () => {
    it('counts only this calendar week\'s time as "this week" on the dashboard', async () => {
      const u = await registerUser(app, { timezone: 'America/New_York' });
      const { weekStart } = localClock('America/New_York');
      const nextMonday = addDays(weekStart, 7);
      await api().post('/api/time-entries').set(bearer(u.token)).send({ startedAt: `${nextMonday}T10:00`, endedAt: `${nextMonday}T11:00` }).expect(201);
      const { body } = await api().get('/api/dashboard').set(bearer(u.token)).expect(200);
      expect(body.time.minutesThisWeek).toBe(0);
    });

    it('exports local calendar days, not UTC days', async () => {
      const prospectId = await prospectFor(kolkata, 'Export Me');
      // 02:00 on Dec 10 in Kolkata is still Dec 9 in UTC.
      await api().post(`/api/prospects/${prospectId}/activities`).set(bearer(kolkata.token)).send({ type: 'email', content: 'Sent the deck', occurredAt: '2026-12-10T02:00+05:30' }).expect(201);
      const csv = (await api().get('/api/export/prospects').set(bearer(kolkata.token)).expect(200)).text;
      const row = csv.split(/\r?\n/).find((l) => l.startsWith('Export Me'));
      expect(row).toContain('2026-12-10');
      expect(row).not.toContain('2026-12-09');
    });
  });
});
