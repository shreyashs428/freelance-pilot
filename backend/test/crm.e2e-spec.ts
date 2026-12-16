import { App, bearer, createApp, http, registerUser, TestUser } from './helpers';

/** Round 4: pipeline intelligence (close dates, stale deals, analytics), CSV import/export, templates, merge. */
describe('CRM & pipeline intelligence (e2e)', () => {
  let app: App;
  let u: TestUser;
  let other: TestUser;
  const api = () => http(app);
  const auth = () => bearer(u.token);
  const create = (body: object, who = u) => api().post('/api/prospects').set(bearer(who.token)).send(body);
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

  beforeAll(async () => {
    app = await createApp();
    u = await registerUser(app, { name: 'Casey Crm' });
    other = await registerUser(app);
  });
  afterAll(async () => app.close());

  describe('expected close date, stage age and stale deals', () => {
    it('stores and validates expectedCloseDate, and exposes stage age', async () => {
      const p = (await create({ name: 'Closer', stage: 'proposal', value: 5000, expectedCloseDate: day(20) }).expect(201)).body;
      expect(p).toMatchObject({ expectedCloseDate: day(20), daysInStage: 0, stale: null });
      expect(p.stageChangedAt).toBe(p.createdAt);
      const bad = await create({ name: 'Bad', expectedCloseDate: '2027-02-30' }).expect(400);
      expect(bad.body.message.join(' ')).toContain('expectedCloseDate');
      const cleared = await api().patch(`/api/prospects/${p.id}`).set(auth()).send({ expectedCloseDate: '' }).expect(200);
      expect(cleared.body.expectedCloseDate).toBeNull();
    });

    it('moves stageChangedAt only when the stage changes', async () => {
      const p = (await create({ name: 'Mover' }).expect(201)).body;
      await new Promise((r) => setTimeout(r, 5));
      const same = (await api().patch(`/api/prospects/${p.id}`).set(auth()).send({ value: 10 }).expect(200)).body;
      expect(same.stageChangedAt).toBe(p.stageChangedAt);
      const moved = (await api().patch(`/api/prospects/${p.id}`).set(auth()).send({ stage: 'qualified' }).expect(200)).body;
      expect(moved.stageChangedAt > p.stageChangedAt).toBe(true);
    });

    it('flags deals whose close date passed and filters with stale=true', async () => {
      const late = (await create({ name: 'Late Deal', stage: 'negotiation', value: 9000, expectedCloseDate: day(-4) }).expect(201)).body;
      expect(late.stale).toMatchObject({ reason: 'close_date_passed', days: 4 });
      const wonLate = (await create({ name: 'Won Late', stage: 'won', expectedCloseDate: day(-4) }).expect(201)).body;
      expect(wonLate.stale).toBeNull();
      const stale = (await api().get('/api/prospects?stale=true').set(auth()).expect(200)).body;
      expect(stale.map((p: { name: string }) => p.name)).toEqual(['Late Deal']);
      await api().get('/api/prospects?stale=maybe').set(auth()).expect(400);
    });
  });

  describe('analytics', () => {
    it('returns funnel, velocity, sources, forecast, lost reasons and stale deals', async () => {
      const a = await create({ name: 'Lost One', source: 'upwork', value: 3000 }).expect(201);
      await api().patch(`/api/prospects/${a.body.id}`).set(auth()).send({ stage: 'proposal' }).expect(200);
      await api().patch(`/api/prospects/${a.body.id}`).set(auth()).send({ stage: 'lost', lostReason: 'Price' }).expect(200);
      const w = await create({ name: 'Winner', source: 'referral', value: 7000 }).expect(201);
      await api().patch(`/api/prospects/${w.body.id}`).set(auth()).send({ stage: 'won' }).expect(200);

      const res = await api().get('/api/prospects/analytics?months=6').set(auth()).expect(200);
      const body = res.body;
      expect(body.months).toBe(6);
      expect(body.funnel.map((f: { stage: string }) => f.stage)).toEqual(['lead', 'contacted', 'qualified', 'proposal', 'negotiation', 'won']);
      expect(body.funnel[0].reached).toBeGreaterThanOrEqual(6);
      expect(body.summary).toMatchObject({ won: 2, lost: 1, wonValue: 7000 });
      expect(body.summary.winRate).toBeCloseTo(66.7, 1);
      expect(body.bySource.find((s: { source: string }) => s.source === 'referral')).toMatchObject({ won: 1, winRate: 100 });
      expect(body.lostReasons).toEqual([{ reason: 'Price', count: 1, value: 3000 }]);
      expect(body.forecast.months).toHaveLength(6);
      expect(body.forecast.months[0].won).toBe(7000);
      expect(body.staleDeals.map((d: { name: string }) => d.name)).toContain('Late Deal');
      expect(body.velocity.find((v: { stage: string }) => v.stage === 'proposal').samples).toBe(1);
      await api().get('/api/prospects/analytics?months=99').set(auth()).expect(400);
    });

    it('is per user', async () => {
      const res = await api().get('/api/prospects/analytics').set(bearer(other.token)).expect(200);
      expect(res.body.summary).toMatchObject({ openDeals: 0, won: 0, lost: 0, winRate: null });
    });
  });

  describe('CSV export and import', () => {
    it('exports prospects as formula-safe CSV that re-imports without mapping', async () => {
      await create({ name: '=HYPERLINK("http://x")', company: 'Evil, Inc', tags: ['a', 'b'] }).expect(201);
      const res = await api().get('/api/export/prospects').set(auth()).expect(200);
      expect(res.headers['content-type']).toContain('text/csv');
      expect(res.headers['content-disposition']).toMatch(/attachment; filename="prospects-\d{4}-\d{2}-\d{2}\.csv"/);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.text.charCodeAt(0)).toBe(0xfeff);
      expect(res.text).toContain(`"'=HYPERLINK(""http://x"")","Evil, Inc"`);
      expect(res.text.split('\r\n')[0]).toBe('﻿Name,Company,Email,Phone,Website,Source,Stage,Value,Probability,Expected close date,Tags,Lead score,Last contacted,Lost reason,Notes,Created');

      const preview = (await api().post('/api/import/prospects/preview').set(bearer(other.token)).send({ csv: res.text }).expect(200)).body;
      expect(preview.mapping).toMatchObject({ name: 'Name', company: 'Company', stage: 'Stage', expectedCloseDate: 'Expected close date', tags: 'Tags' });
      expect(preview.counts.invalid).toBe(0);
      expect(preview.rows.find((r: { data: { name: string } }) => r.data.name.startsWith('=HYPERLINK'))).toBeTruthy();
    });

    it('exports tasks', async () => {
      await api().post('/api/tasks').set(auth()).send({ title: 'Export me', dueDate: day(1), tags: ['x'] }).expect(201);
      const res = await api().get('/api/export/tasks').set(auth()).expect(200);
      expect(res.text).toContain('Export me,todo,medium');
      await api().get('/api/export/invoices').set(auth()).expect(400);
    });

    const csv = [
      'Full name,Organization,E-mail,Deal value,Stage,Lead source,Close date,Tags',
      'Ada Byron,Engines Ltd,ada@engines.io,"$12,000",Proposal sent,Referral,2027-03-01,"vip; math"',
      'Ada B.,Engines,ADA@engines.io,500,lead,,,',
      'Grace Hopper,Navy,grace@navy.mil,9000,qualified,cold email,03/15/2027,',
      ',No Name Co,,,,,,',
      'Closer,Acme,closer@acme.io,100,won,website,not a date,',
    ].join('\n');

    it('previews with suggested mapping, duplicate detection and per-row errors', async () => {
      await create({ name: 'Grace Hopper', company: 'Navy', email: 'grace@navy.mil', value: 1 }).expect(201);
      const res = await api().post('/api/import/prospects/preview').set(auth()).send({ csv }).expect(200);
      const b = res.body;
      expect(b.headers).toHaveLength(8);
      expect(b.suggestedMapping).toEqual({ name: 'Full name', company: 'Organization', email: 'E-mail', value: 'Deal value', stage: 'Stage', source: 'Lead source', expectedCloseDate: 'Close date', tags: 'Tags' });
      expect(b.counts).toEqual({ new: 2, duplicate: 2, invalid: 1 });
      const [ada, adaDup, grace, noName, closer] = b.rows;
      expect(ada).toMatchObject({ status: 'new', data: { name: 'Ada Byron', value: 12000, stage: 'proposal', source: 'referral', expectedCloseDate: '2027-03-01', tags: ['vip', 'math'] } });
      expect(adaDup).toMatchObject({ status: 'duplicate', duplicateOf: { id: null, row: 1 } });
      expect(grace).toMatchObject({ status: 'duplicate', data: { source: 'cold_outreach', expectedCloseDate: '2027-03-15' }, duplicateOf: { label: 'Grace Hopper (Navy)' } });
      expect(grace.duplicateOf.id).toEqual(expect.any(String));
      expect(noName).toMatchObject({ status: 'invalid', errors: ['Name is required'] });
      expect(closer).toMatchObject({ status: 'new', warnings: ['Expected close date “not a date” is not a date; left empty'] });
    });

    it('rejects bad mappings, headers-only files and other users never see duplicates', async () => {
      await api().post('/api/import/prospects/preview').set(auth()).send({ csv, mapping: { name: 'Nope' } }).expect(400);
      await api().post('/api/import/prospects/preview').set(auth()).send({ csv, mapping: { company: 'Organization' } }).expect(400);
      await api().post('/api/import/prospects/preview').set(auth()).send({ csv, mapping: { bogus: 'Stage', name: 'Full name' } }).expect(400);
      await api().post('/api/import/prospects/preview').set(auth()).send({ csv: 'Name,Email\n' }).expect(400);
      const theirs = (await api().post('/api/import/prospects/preview').set(bearer(other.token)).send({ csv }).expect(200)).body;
      expect(theirs.counts).toEqual({ new: 3, duplicate: 1, invalid: 1 });
    });

    it('imports in one transaction: skip, then update duplicates', async () => {
      const r1 = (await api().post('/api/import/prospects').set(auth()).send({ csv, duplicates: 'skip' }).expect(200)).body;
      expect(r1).toEqual({ entity: 'prospects', created: 2, updated: 0, skipped: 2, invalid: 1, errors: [{ row: 4, message: 'Name is required' }] });
      const ada = (await api().get('/api/prospects?q=engines').set(auth()).expect(200)).body;
      expect(ada).toHaveLength(1);
      expect(ada[0]).toMatchObject({ name: 'Ada Byron', stage: 'proposal', probability: 60, value: 12000, tags: ['vip', 'math'] });

      const r2 = (await api().post('/api/import/prospects').set(auth()).send({ csv, duplicates: 'update' }).expect(200)).body;
      expect(r2).toMatchObject({ created: 0, updated: 3, skipped: 1, invalid: 1 });
      const grace = (await api().get('/api/prospects?q=navy').set(auth()).expect(200)).body[0];
      expect(grace).toMatchObject({ value: 9000, stage: 'qualified', source: 'cold_outreach' });
      const detail = (await api().get(`/api/prospects/${grace.id}`).set(auth()).expect(200)).body;
      expect(detail.activities.some((a: { type: string }) => a.type === 'stage_change')).toBe(true);
    });

    it('imports tasks, linking projects by name', async () => {
      const project = (await api().post('/api/projects').set(auth()).send({ name: 'Website Revamp' }).expect(201)).body;
      const taskCsv = 'Task;Due;Priority;Project;Status\nWrite copy;2027-01-05;P1;website revamp;Doing\nShip it;;;Unknown project;done\nWrite copy;2027-01-05;;;';
      const pre = (await api().post('/api/import/tasks/preview').set(auth()).send({ csv: taskCsv }).expect(200)).body;
      expect(pre.counts).toEqual({ new: 2, duplicate: 1, invalid: 0 });
      expect(pre.rows[0].data).toEqual({ title: 'Write copy', dueDate: '2027-01-05', priority: 'urgent', status: 'in_progress', projectId: project.id });
      expect(pre.rows[1].warnings).toEqual(['No project named “Unknown project”; left unlinked']);
      const res = (await api().post('/api/import/tasks').set(auth()).send({ csv: taskCsv }).expect(200)).body;
      expect(res).toMatchObject({ created: 2, skipped: 1 });
      const tasks = (await api().get(`/api/tasks?projectId=${project.id}`).set(auth()).expect(200)).body;
      expect(tasks.map((t: { title: string }) => t.title)).toEqual(['Write copy']);
    });
  });

  describe('duplicates and merge', () => {
    let target: string;
    let source: string;

    it('finds duplicate groups', async () => {
      target = (await create({ name: 'Merge Target', company: 'Dupe Co', email: 'm@dupe.co', value: 4000, stage: 'proposal', tags: ['a'], notes: 'Main record' }).expect(201)).body.id;
      source = (await create({ name: 'M. Target', company: null, email: 'M@DUPE.CO', phone: '+44 20 7946 0000', source: 'website', tags: ['b'], notes: 'Web form', expectedCloseDate: day(30) }).expect(201)).body.id;
      const groups = (await api().get('/api/prospects/duplicates').set(auth()).expect(200)).body;
      const g = groups.find((x: { prospects: { id: string }[] }) => x.prospects.some((p) => p.id === target));
      expect(g).toMatchObject({ reason: 'same_email', label: 'Same email address' });
      expect(g.prospects.map((p: { id: string }) => p.id).sort()).toEqual([target, source].sort());
      expect((await api().get('/api/prospects/duplicates').set(bearer(other.token)).expect(200)).body.every((x: { prospects: { name: string }[] }) => x.prospects.every((p) => p.name !== 'Merge Target'))).toBe(true);
    });

    it('merges records and moves everything linked to the source', async () => {
      await api().post(`/api/prospects/${source}/activities`).set(auth()).send({ type: 'call', content: 'Called from the web form' }).expect(201);
      await api().post('/api/follow-ups').set(auth()).send({ prospectId: source, title: 'Ping', dueAt: new Date(Date.now() + 86_400_000).toISOString() }).expect(201);
      const task = (await api().post('/api/tasks').set(auth()).send({ title: 'Linked task', prospectId: source }).expect(201)).body;

      await api().post(`/api/prospects/${target}/merge`).set(auth()).send({ sourceId: target }).expect(400);
      await api().post(`/api/prospects/${target}/merge`).set(auth()).send({ sourceId: source, fields: { stage: 'maybe' } }).expect(400);
      await api().post(`/api/prospects/${target}/merge`).set(bearer(other.token)).send({ sourceId: source }).expect(404);

      const merged = (await api().post(`/api/prospects/${target}/merge`).set(auth()).send({ sourceId: source, fields: { name: 'target', source: 'source' } }).expect(200)).body;
      expect(merged).toMatchObject({ id: target, name: 'Merge Target', company: 'Dupe Co', email: 'm@dupe.co', phone: '+44 20 7946 0000', source: 'website', stage: 'proposal', value: 4000, expectedCloseDate: day(30), tags: ['a', 'b'] });
      expect(merged.notes).toBe('Main record\n\n— Merged from M. Target —\nWeb form');
      expect(merged.activities.some((a: { content: string }) => a.content === 'Called from the web form')).toBe(true);
      expect(merged.activities[0].content).toContain('Merged duplicate M. Target');
      expect(merged.followUps.map((f: { title: string }) => f.title)).toContain('Ping');
      expect(merged.tasks.map((t: { id: string }) => t.id)).toContain(task.id);
      expect(merged.lastContactedAt).toBeTruthy();
      await api().get(`/api/prospects/${source}`).set(auth()).expect(404);
    });
  });

  describe('templates', () => {
    let templateId: string;
    let prospectId: string;

    beforeAll(async () => {
      await api().patch('/api/auth/me').set(auth()).send({ businessName: 'Casey Studio', hourlyRate: 120 }).expect(200);
      templateId = (
        await api()
          .post('/api/knowledge')
          .set(auth())
          .send({ title: 'Follow-up', kind: 'template', content: 'Subject: Hi {{prospect.firstName}}\n\nAbout {{prospect.company | "your team"}}: {{prospect.value}} at {{me.hourlyRate}}/h. {{prospect.website}} {{oops.var}}\n{{me.businessName}}' })
          .expect(201)
      ).body.id;
      prospectId = (await create({ name: 'Nora Quinn', value: 2500, expectedCloseDate: '2027-01-12' }).expect(201)).body.id;
    });

    it('lists template documents with their variables', async () => {
      const res = (await api().get('/api/templates').set(auth()).expect(200)).body;
      expect(res.variables.map((v: { name: string }) => v.name)).toContain('prospect.firstName');
      expect(res.templates).toEqual([expect.objectContaining({ id: templateId, title: 'Follow-up', hasSubject: true, variables: ['prospect.firstName', 'prospect.company', 'prospect.value', 'me.hourlyRate', 'prospect.website', 'oops.var', 'me.businessName'] })]);
    });

    it('renders a template for a prospect', async () => {
      const r = (await api().post('/api/templates/render').set(auth()).send({ templateId, prospectId }).expect(200)).body;
      expect(r.subject).toBe('Hi Nora');
      expect(r.body).toBe('About your team: $2,500 at $120/h. [prospect.website] {{oops.var}}\nCasey Studio');
      expect(r.missing).toEqual(['prospect.website']);
      expect(r.unknown).toEqual(['oops.var']);
      expect(r).toMatchObject({ templateId, title: 'Follow-up', prospectId });
    });

    it('renders ad-hoc content and enforces ownership', async () => {
      const r = (await api().post('/api/templates/render').set(auth()).send({ content: 'Thanks, {{me.firstName}}' }).expect(200)).body;
      expect(r).toMatchObject({ subject: null, body: 'Thanks, Casey' });
      await api().post('/api/templates/render').set(auth()).send({}).expect(400);
      await api().post('/api/templates/render').set(bearer(other.token)).send({ templateId }).expect(404);
      await api().post('/api/templates/render').set(bearer(other.token)).send({ content: 'x', prospectId }).expect(404);
    });
  });

  it('saved views accept the stale filter', async () => {
    const v = await api().post('/api/views').set(auth()).send({ scope: 'prospects', name: 'Going cold', filters: { stale: 'true', view: 'table' } }).expect(201);
    expect(v.body.filters).toEqual({ stale: 'true', view: 'table' });
  });

  it('AI proposal route is 503 when AI is off and checks ownership first', async () => {
    const id = (await create({ name: 'Proposal P' }).expect(201)).body.id;
    await api().post('/api/ai/proposals').set(bearer(other.token)).send({ prospectId: id }).expect(404);
    await api().post('/api/ai/proposals').set(auth()).send({ prospectId: 'nope' }).expect(400);
    const res = await api().post('/api/ai/proposals').set(auth()).send({ prospectId: id, brief: 'Phase 1 only' });
    expect(res.status).toBe(503);
  });
});
