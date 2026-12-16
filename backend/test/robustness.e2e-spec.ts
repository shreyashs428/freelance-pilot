import { App, bearer, createApp, http, registerUser, TestUser } from './helpers';

/** Round 13: backend robustness — import limits and malformed CSV, tag caps, error shapes, Unicode search, cascades. */
describe('Backend robustness (e2e)', () => {
  let app: App;
  let u: TestUser;
  const api = () => http(app);
  const auth = () => bearer(u.token);
  const iso = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();
  const MIN = 60_000;
  const twentyTags = Array.from({ length: 20 }, (_, i) => `t${i + 1}`);

  beforeAll(async () => {
    app = await createApp();
    u = await registerUser(app, { name: 'Robin Robust' });
  });
  afterAll(async () => app.close());

  describe('CSV import', () => {
    it('accepts a CSV up to the documented 950,000 characters even when its JSON body is larger than 1 MB', async () => {
      const row = `Émilie Dubois,Ölberg GmbH,"${'Größe — naïve café notes. '.repeat(24)}"\n`;
      const csv = 'Name,Company,Notes\n' + row.repeat(Math.floor(930_000 / row.length));
      expect(csv.length).toBeLessThanOrEqual(950_000);
      expect(Buffer.byteLength(JSON.stringify({ csv }))).toBeGreaterThan(1024 * 1024);
      const res = await api().post('/api/import/prospects/preview').set(auth()).send({ csv }).expect(200);
      expect(res.body.totalRows).toBe(Math.floor(930_000 / row.length));
    });

    it('answers 400 naming the line when a quoted value is never closed, instead of swallowing the rest of the file', async () => {
      const csv = 'Name,Company\r\nGrace Hopper,Navy\r\n"Ada, Byron,Engines\r\nAlan Turing,Bletchley\r\n';
      const res = await api().post('/api/import/prospects/preview').set(auth()).send({ csv }).expect(400);
      expect(res.body).toMatchObject({ statusCode: 400, error: 'Bad Request' });
      expect(res.body.message).toMatch(/^Line 3 opens a quoted value/);
      await api().post('/api/import/prospects').set(auth()).send({ csv }).expect(400);
    });

    it('in update mode, updates an existing record at most once (a second row matching it counts as a duplicate)', async () => {
      const existing = (await api().post('/api/prospects').set(auth()).send({ name: 'Linus Lovelace', company: 'Twice Co', email: 'linus@twice.io' }).expect(201)).body;
      const csv = 'Name,Company,Email,Value\nL. Lovelace,,linus@twice.io,1000\nLinus Lovelace,Twice Co,other@x.io,2000\n';
      const pre = (await api().post('/api/import/prospects/preview').set(auth()).send({ csv }).expect(200)).body;
      expect(pre.rows[0].status).toBe('duplicate');
      expect(pre.rows[1].status).toBe('duplicate');
      const res = (await api().post('/api/import/prospects').set(auth()).send({ csv, duplicates: 'update' }).expect(200)).body;
      expect(res).toMatchObject({ created: 0, updated: 1, skipped: 1 });
      const after = (await api().get(`/api/prospects/${existing.id}`).set(auth()).expect(200)).body;
      expect(after).toMatchObject({ email: 'linus@twice.io', value: 1000 });
    });

    it('reads estimates written with units and money with a k suffix', async () => {
      const csv = 'Task,Estimate\nUnits two hours,2h\nUnits ninety,1h 30m\nUnits clock,1:30\nUnits plain,45\nUnits words,2 hours and 15 minutes\nUnits junk,soon\n';
      const pre = (await api().post('/api/import/tasks/preview').set(auth()).send({ csv }).expect(200)).body;
      expect(pre.rows.slice(0, 5).map((r: { data: { estimateMinutes: number } }) => r.data.estimateMinutes)).toEqual([120, 90, 90, 45, 135]);
      expect(pre.rows[5].data.estimateMinutes).toBeUndefined();
      expect(pre.rows[5].warnings).toEqual(['Estimate (min) “soon” is not a number; left empty']);
      const money = (await api().post('/api/import/prospects/preview').set(auth()).send({ csv: 'Name,Value\nKay Kilo,5k\nMia Mega,"$1.2M"\n' }).expect(200)).body;
      expect(money.rows.map((r: { data: { value: number } }) => r.data.value)).toEqual([5000, 1_200_000]);
    });
  });

  describe('tags stay within the 20-tag limit', () => {
    it('bulk "addTags" keeps a task editable', async () => {
      const task = (await api().post('/api/tasks').set(auth()).send({ title: 'Full of tags', tags: twentyTags }).expect(201)).body;
      await api().post('/api/tasks/bulk').set(auth()).send({ ids: [task.id], action: 'update', patch: { addTags: ['extra1', 'extra2'] } }).expect(200);
      const after = (await api().get(`/api/tasks/${task.id}`).set(auth()).expect(200)).body;
      expect(after.tags).toEqual(twentyTags);
      await api().patch(`/api/tasks/${task.id}`).set(auth()).send({ tags: after.tags, title: 'Still editable' }).expect(200);
    });

    it('merging prospects and import updates keep at most 20 tags (the target’s first)', async () => {
      const target = (await api().post('/api/prospects').set(auth()).send({ name: 'Tag Target', tags: twentyTags }).expect(201)).body;
      const source = (await api().post('/api/prospects').set(auth()).send({ name: 'Tag Source', tags: ['s1', 's2'] }).expect(201)).body;
      const merged = (await api().post(`/api/prospects/${target.id}/merge`).set(auth()).send({ sourceId: source.id }).expect(200)).body;
      expect(merged.tags).toEqual(twentyTags);
      await api().patch(`/api/prospects/${target.id}`).set(auth()).send({ tags: merged.tags }).expect(200);

      const csv = 'Name,Tags\nTag Target,"i1, i2"\n';
      await api().post('/api/import/prospects').set(auth()).send({ csv, duplicates: 'update' }).expect(200);
      const imported = (await api().get(`/api/prospects/${target.id}`).set(auth()).expect(200)).body;
      expect(imported.tags).toHaveLength(20);
      await api().patch(`/api/prospects/${target.id}`).set(auth()).send({ tags: imported.tags }).expect(200);
    });
  });

  describe('error responses keep the contract shape', () => {
    it('malformed or null JSON bodies say "Malformed JSON body"', async () => {
      for (const body of ['{"name": ', '{name: 1}', 'null']) {
        const res = await api().post('/api/prospects').set(auth()).set('Content-Type', 'application/json').send(body).expect(400);
        expect(res.body).toEqual(expect.objectContaining({ statusCode: 400, error: 'Bad Request', message: 'Malformed JSON body' }));
      }
    });

    it('oversized bodies answer 413 "Request body is too large", also on the import routes past 4 MB', async () => {
      const big = await api().post('/api/prospects').set(auth()).send({ name: 'Big', notes: 'x'.repeat(1_100_000) }).expect(413);
      expect(big.body).toEqual(expect.objectContaining({ statusCode: 413, message: 'Request body is too large' }));
      const huge = await api().post('/api/import/prospects/preview').set(auth()).send({ csv: 'x'.repeat(4_300_000) }).expect(413);
      expect(huge.body.message).toBe('Request body is too large');
    });
  });

  describe('search is case-insensitive beyond ASCII', () => {
    it('finds accented names, companies, tags and memories in any case', async () => {
      await api().post('/api/prospects').set(auth()).send({ name: 'Émilie Dubois', company: 'Ölberg GmbH' }).expect(201);
      for (const q of ['Émilie', 'émilie', 'ÉMILIE', 'ölberg', 'ÖLBERG']) {
        const res = (await api().get(`/api/prospects?q=${encodeURIComponent(q)}`).set(auth()).expect(200)).body;
        expect(res.map((p: { name: string }) => p.name)).toContain('Émilie Dubois');
      }
      const global = (await api().get(`/api/search?q=${encodeURIComponent('émilie')}`).set(auth()).expect(200)).body;
      expect(global.prospects.map((p: { name: string }) => p.name)).toEqual(['Émilie Dubois']);

      await api().post('/api/tasks').set(auth()).send({ title: 'Tagged ürgent', tags: ['Ürgent'] }).expect(201);
      const tagged = (await api().get(`/api/tasks?tag=${encodeURIComponent('ÜRGENT')}`).set(auth()).expect(200)).body;
      expect(tagged.map((t: { title: string }) => t.title)).toEqual(['Tagged ürgent']);

      await api().post('/api/ai/memories').set(auth()).send({ content: 'Zoë at Ölberg wants invoices in euros.' }).expect(201);
      expect((await api().get(`/api/ai/memories?q=${encodeURIComponent('ölberg')}`).set(auth()).expect(200)).body).toHaveLength(1);
    });
  });

  describe('saved views follow merges and deletes', () => {
    it('relinks a view to the merge target and drops filters on deleted prospects and projects', async () => {
      const target = (await api().post('/api/prospects').set(auth()).send({ name: 'View Target' }).expect(201)).body;
      const source = (await api().post('/api/prospects').set(auth()).send({ name: 'View Source' }).expect(201)).body;
      const doomed = (await api().post('/api/prospects').set(auth()).send({ name: 'View Doomed' }).expect(201)).body;
      const project = (await api().post('/api/projects').set(auth()).send({ name: 'View Project' }).expect(201)).body;
      const mergedView = (await api().post('/api/views').set(auth()).send({ scope: 'tasks', name: 'Source tasks', filters: { prospectId: source.id } }).expect(201)).body;
      const doomedView = (await api().post('/api/views').set(auth()).send({ scope: 'tasks', name: 'Doomed urgent', filters: { prospectId: doomed.id, priority: 'urgent' } }).expect(201)).body;
      const projectView = (await api().post('/api/views').set(auth()).send({ scope: 'tasks', name: 'Project tasks', filters: { projectId: project.id, due: 'week' } }).expect(201)).body;

      await api().post(`/api/prospects/${target.id}/merge`).set(auth()).send({ sourceId: source.id }).expect(200);
      await api().delete(`/api/prospects/${doomed.id}`).set(auth()).expect(200);
      await api().delete(`/api/projects/${project.id}`).set(auth()).expect(200);

      const views = (await api().get('/api/views?scope=tasks').set(auth()).expect(200)).body as { id: string; filters: Record<string, unknown> }[];
      const byId = (id: string) => views.find((v) => v.id === id)!.filters;
      expect(byId(mergedView.id)).toEqual({ prospectId: target.id });
      expect(byId(doomedView.id)).toEqual({ priority: 'urgent' });
      expect(byId(projectView.id)).toEqual({ due: 'week' });
    });
  });

  describe('time logged before a task had a project', () => {
    it('counts for the project once the task joins it, and keeps the project when the task is deleted', async () => {
      const project = (await api().post('/api/projects').set(auth()).send({ name: 'Late link', hourlyRate: 200 }).expect(201)).body;
      const task = (await api().post('/api/tasks').set(auth()).send({ title: 'Unfiled work' }).expect(201)).body;
      const entry = (await api().post('/api/time-entries').set(auth()).send({ taskId: task.id, startedAt: iso(120 * MIN), endedAt: iso(0) }).expect(201)).body;
      expect(entry.projectId).toBeNull();

      await api().patch(`/api/tasks/${task.id}`).set(auth()).send({ projectId: project.id }).expect(200);
      const card = (await api().get(`/api/projects/${project.id}`).set(auth()).expect(200)).body;
      expect(card).toMatchObject({ trackedMinutes: 120, billableMinutes: 120 });
      const unbilled = (await api().get(`/api/invoices/unbilled?projectId=${project.id}`).set(auth()).expect(200)).body;
      expect(unbilled).toMatchObject({ minutes: 120, amount: 400 });

      const other = (await api().post('/api/tasks').set(auth()).send({ title: 'Bulk filed' }).expect(201)).body;
      const otherEntry = (await api().post('/api/time-entries').set(auth()).send({ taskId: other.id, startedAt: iso(30 * MIN), endedAt: iso(0) }).expect(201)).body;
      await api().post('/api/tasks/bulk').set(auth()).send({ ids: [other.id], action: 'update', patch: { projectId: project.id } }).expect(200);

      await api().delete(`/api/tasks/${task.id}`).set(auth()).expect(200);
      await api().post('/api/tasks/bulk').set(auth()).send({ ids: [other.id], action: 'delete' }).expect(200);
      const entries = (await api().get('/api/time-entries').set(auth()).expect(200)).body as { id: string; projectId: string | null; taskId: string | null }[];
      for (const id of [entry.id, otherEntry.id]) {
        expect(entries.find((e) => e.id === id)).toMatchObject({ projectId: project.id, taskId: null });
      }
      expect((await api().get(`/api/projects/${project.id}`).set(auth()).expect(200)).body.trackedMinutes).toBe(150);
    });
  });

  describe('knowledge uploads from Windows tools', () => {
    it('reads Windows-1252 and UTF-16 text files', async () => {
      const cp1252 = Buffer.from([...Buffer.from('Caf'), 0xe9, ...Buffer.from(' M'), 0xfc, ...Buffer.from('ller costs 50 '), 0x80]);
      const a = (await api().post('/api/knowledge/upload').set(auth()).attach('file', cp1252, 'notes-ansi.txt').expect(201)).body;
      expect(a.content).toBe('Café Müller costs 50 €');
      const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Zoë – Ölberg\r\nKick-off', 'utf16le')]);
      const b = (await api().post('/api/knowledge/upload').set(auth()).attach('file', utf16, 'notes-unicode.txt').expect(201)).body;
      expect(b.content).toBe('Zoë – Ölberg\r\nKick-off');
    });
  });
});

describe('Rate limiting message (e2e)', () => {
  let app: App;
  const previous = process.env.RATE_LIMIT;

  beforeAll(async () => {
    app = await createApp({ RATE_LIMIT: '2' });
  });
  afterAll(async () => {
    await app.close();
    if (previous === undefined) delete process.env.RATE_LIMIT;
    else process.env.RATE_LIMIT = previous;
  });

  it('answers 429 with a readable message instead of the exception class name', async () => {
    const who = await registerUser(app);
    let res = await http(app).get('/api/prospects').set(bearer(who.token));
    for (let i = 0; i < 4 && res.status !== 429; i++) res = await http(app).get('/api/prospects').set(bearer(who.token));
    expect(res.status).toBe(429);
    expect(res.body).toEqual(expect.objectContaining({ statusCode: 429 }));
    expect(res.body.message).toMatch(/^Too many requests\. Try again in \d+ seconds?\.$/);
  });
});
