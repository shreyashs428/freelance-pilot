import { App, bearer, createApp, http, registerUser, TestUser } from './helpers';

/** Round 14: cross-service contract drift — what the services send and accept against docs/API_CONTRACT.md. */
describe('Contract drift (e2e)', () => {
  let app: App;
  let u: TestUser;
  const api = () => http(app);
  const auth = () => bearer(u.token);

  beforeAll(async () => {
    app = await createApp();
    u = await registerUser(app, { name: 'Casey Contract', timezone: 'Europe/Berlin' });
  });
  afterAll(async () => app.close());

  describe('tasks CSV export → import round trip', () => {
    it('keeps "Completed at" and "Repeats" (they used to become the import time and a one-off task)', async () => {
      const weekly = (
        await api()
          .post('/api/tasks')
          .set(auth())
          .send({ title: 'Weekly client report', dueDate: '2026-12-21', recurrence: { freq: 'weekly', interval: 2, weekdays: [1, 4], until: '2027-06-30' } })
          .expect(201)
      ).body;
      await api().post('/api/tasks').set(auth()).send({ title: 'Monthly invoice run', dueDate: '2026-12-31', recurrence: { freq: 'monthly', monthDay: 31 } }).expect(201);
      const done = (await api().post('/api/tasks').set(auth()).send({ title: 'Ship the landing page', dueDate: '2026-11-30' }).expect(201)).body;
      await api().patch(`/api/tasks/${done.id}`).set(auth()).send({ status: 'done' }).expect(200);

      const csv = (await api().get('/api/export/tasks').set(auth()).expect(200)).text;
      // The stored completion day, as the export shows it (Berlin); then pretend it was a week earlier.
      const completedDay = /Ship the landing page,done,.*?,(\d{4}-\d{2}-\d{2}),\d{4}-\d{2}-\d{2},/.exec(csv)?.[1];
      expect(completedDay).toBeDefined();
      const edited = csv.replace(/(Ship the landing page,done,[^\n]*?,)\d{4}-\d{2}-\d{2}(,\d{4}-\d{2}-\d{2},)/, '$12026-12-01$2');
      expect(edited).not.toBe(csv);

      const other = await registerUser(app, { name: 'Ida Import', timezone: 'Europe/Berlin' });
      const preview = (await api().post('/api/import/tasks/preview').set(bearer(other.token)).send({ csv: edited }).expect(200)).body;
      expect(preview.mapping).toMatchObject({ recurrence: 'Repeats', completedAt: 'Completed at' });
      expect(preview.rows.flatMap((r: { warnings: string[] }) => r.warnings)).toEqual([]);
      await api().post('/api/import/tasks').set(bearer(other.token)).send({ csv: edited }).expect(200);

      const tasks = (await api().get('/api/tasks?includeDone=true').set(bearer(other.token)).expect(200)).body as Record<string, any>[];
      const byTitle = (t: string) => tasks.find((x) => x.title === t)!;
      expect(byTitle('Weekly client report').recurrence).toEqual(weekly.recurrence);
      expect(byTitle('Weekly client report').recurrenceLabel).toBe('Every 2 weeks on Mon, Thu until 2027-06-30');
      expect(byTitle('Monthly invoice run').recurrence).toMatchObject({ freq: 'monthly', interval: 1, monthDay: 31 });
      // Noon in the user's timezone on the exported day.
      expect(byTitle('Ship the landing page').completedAt).toBe('2026-12-01T11:00:00.000Z');
      // A second export of the imported data reads the same.
      const again = (await api().get('/api/export/tasks').set(bearer(other.token)).expect(200)).text;
      expect(again).toContain('Every 2 weeks on Mon, Thu until 2027-06-30');
      expect(again).toMatch(/Ship the landing page,done,.*?,2026-12-01,/);
    });

    it('reads common ways of writing a repeat rule and warns about the rest instead of failing the import', async () => {
      const csv = [
        'Title,Due date,Status,Repeats,Completed at',
        'A,2026-12-21,todo,Every week on Monday & Wednesday,',
        'B,2026-12-21,todo,every 3 days,',
        'C,2026-12-21,todo,Fortnightly-ish,',
        'D,2026-12-21,todo,Weekly until 2026-12-01,',
        'E,2026-12-21,todo,,2026-12-01',
        'F,2026-12-10,done,,2099-01-01',
      ].join('\n');
      const rows = (await api().post('/api/import/tasks/preview').set(auth()).send({ csv }).expect(200)).body.rows as { data: any; warnings: string[] }[];
      expect(rows[0].data.recurrence).toEqual({ freq: 'weekly', interval: 1, weekdays: [1, 3] });
      expect(rows[1].data.recurrence).toEqual({ freq: 'daily', interval: 3 });
      expect(rows[2].warnings).toEqual(['Repeats “Fortnightly-ish” is not a repeat rule; imported as a one-off task']);
      expect(rows[3].data.recurrence).toBeUndefined();
      expect(rows[3].warnings[0]).toMatch(/before the due date/);
      expect(rows[4].data.completedAt).toBeUndefined();
      expect(rows[4].warnings).toEqual(['Completed at is only kept for tasks with status done; ignored']);
      expect(rows[5].warnings[0]).toMatch(/in the future/);
      const res = (await api().post('/api/import/tasks').set(auth()).send({ csv }).expect(200)).body;
      expect(res).toMatchObject({ created: 6, invalid: 0 });
    });

    it('in update mode, sets the file’s completion day on a matching done task', async () => {
      const t = (await api().post('/api/tasks').set(auth()).send({ title: 'Archive old files', dueDate: '2026-12-02', status: 'done' }).expect(201)).body;
      const csv = 'Title,Due date,Status,Completed at\nArchive old files,2026-12-02,done,2026-12-03\n';
      await api().post('/api/import/tasks').set(auth()).send({ csv, duplicates: 'update' }).expect(200);
      const after = (await api().get(`/api/tasks/${t.id}`).set(auth()).expect(200)).body;
      expect(after.completedAt).toBe('2026-12-03T11:00:00.000Z');
    });
  });
});
