import { App, bearer, createApp, http, registerUser, sleep, TestUser } from './helpers';

describe('Knowledge base & RAG corpus (e2e)', () => {
  let app: App;
  let u: TestUser;
  const api = () => http(app);

  beforeAll(async () => {
    app = await createApp();
    u = await registerUser(app);
  });
  afterAll(async () => app.close());

  it('creates, reads, lists (with excerpt, without content), updates and deletes docs', async () => {
    const project = (await api().post('/api/projects').set(bearer(u.token)).send({ name: 'KB project' }).expect(201)).body;
    const content = `# Rate card\n\nDiscovery workshop: **$1,500** flat.\n\n${'Lorem ipsum dolor sit amet. '.repeat(30)}`;
    const created = await api()
      .post('/api/knowledge')
      .set(bearer(u.token))
      .send({ title: 'Rate card 2026', kind: 'template', content, tags: ['pricing'], projectId: project.id })
      .expect(201);
    expect(created.body).toMatchObject({ title: 'Rate card 2026', kind: 'template', content, tags: ['pricing'], projectId: project.id, projectName: 'KB project', prospectId: null, prospectName: null });
    expect(created.body.wordCount).toBe(content.trim().split(/\s+/).length);

    const list = await api().get('/api/knowledge').set(bearer(u.token)).expect(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].content).toBeUndefined();
    expect(list.body[0].excerpt.startsWith('Rate card Discovery workshop: $1,500 flat.')).toBe(true);
    expect(list.body[0].excerpt.length).toBeLessThanOrEqual(240);

    expect((await api().get('/api/knowledge?q=workshop').set(bearer(u.token)).expect(200)).body).toHaveLength(1);
    expect((await api().get('/api/knowledge?q=nothing-here').set(bearer(u.token)).expect(200)).body).toHaveLength(0);
    expect((await api().get('/api/knowledge?kind=proposal').set(bearer(u.token)).expect(200)).body).toHaveLength(0);
    expect((await api().get(`/api/knowledge?projectId=${project.id}`).set(bearer(u.token)).expect(200)).body).toHaveLength(1);

    const one = await api().get(`/api/knowledge/${created.body.id}`).set(bearer(u.token)).expect(200);
    expect(one.body.content).toBe(content);
    const upd = await api().patch(`/api/knowledge/${created.body.id}`).set(bearer(u.token)).send({ content: 'three short words', kind: 'note' }).expect(200);
    expect(upd.body).toMatchObject({ wordCount: 3, kind: 'note', title: 'Rate card 2026' });
    await api().delete(`/api/knowledge/${created.body.id}`).set(bearer(u.token)).expect(200, { ok: true });
    await api().get(`/api/knowledge/${created.body.id}`).set(bearer(u.token)).expect(404);
  });

  it('validates docs', async () => {
    await api().post('/api/knowledge').set(bearer(u.token)).send({ title: 'x', content: '' }).expect(400);
    await api().post('/api/knowledge').set(bearer(u.token)).send({ title: 'x', content: 'y', kind: 'poem' }).expect(400);
    await api().post('/api/knowledge').set(bearer(u.token)).send({ content: 'y' }).expect(400);
  });

  it('uploads a text file (title from filename, kind and links from fields)', async () => {
    const prospect = (await api().post('/api/prospects').set(bearer(u.token)).send({ name: 'Upload Co' }).expect(201)).body;
    const res = await api()
      .post('/api/knowledge/upload')
      .set(bearer(u.token))
      .field('kind', 'meeting')
      .field('prospectId', prospect.id)
      .attach('file', Buffer.from('﻿# Kickoff notes\nPromised a Figma prototype by Friday.'), 'kickoff-notes.md')
      .expect(201);
    expect(res.body).toMatchObject({ title: 'kickoff-notes', kind: 'meeting', prospectId: prospect.id, prospectName: 'Upload Co', content: '# Kickoff notes\nPromised a Figma prototype by Friday.' });
    const csv = await api().post('/api/knowledge/upload').set(bearer(u.token)).attach('file', Buffer.from('a,b\n1,2'), 'data.csv').expect(201);
    expect(csv.body.title).toBe('data');
  });

  it('rejects bad uploads: extension, binary content, size, missing file', async () => {
    const ext = await api().post('/api/knowledge/upload').set(bearer(u.token)).attach('file', Buffer.from('%PDF-1.4'), 'contract.pdf').expect(400);
    expect(ext.body).toMatchObject({ statusCode: 400, error: 'Bad Request' });
    expect(ext.body.message).toMatch(/\.pdf/);
    await api().post('/api/knowledge/upload').set(bearer(u.token)).attach('file', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe, 0x00]), 'image.txt').expect(400);
    const big = await api().post('/api/knowledge/upload').set(bearer(u.token)).attach('file', Buffer.alloc(2 * 1024 * 1024 + 10, 'a'), 'big.txt').expect(413);
    expect(big.body).toMatchObject({ statusCode: 413 });
    await api().post('/api/knowledge/upload').set(bearer(u.token)).field('kind', 'note').expect(400);
  });

  describe('corpus', () => {
    let v: TestUser;
    beforeAll(async () => {
      v = await registerUser(app);
    });

    it('returns every source type with ids, metadata and readable text', async () => {
      const post = (p: string, body: object) => api().post(p).set(bearer(v.token)).send(body).expect(201).then((r) => r.body);
      const prospect = await post('/api/prospects', { name: 'Sarah Chen', company: 'Acme', stage: 'proposal', tags: ['saas'], notes: 'Wants SSO.' });
      const project = await post('/api/projects', { name: 'Acme portal', prospectId: prospect.id });
      const activity = await post(`/api/prospects/${prospect.id}/activities`, { type: 'call', content: 'Promised revised SOW by Friday' });
      const task = await post('/api/tasks', { title: 'Revise SOW', projectId: project.id, prospectId: prospect.id, tags: ['docs'] });
      const doc = await post('/api/knowledge', { title: 'Acme SOW', kind: 'contract', content: 'Scope: portal.', prospectId: prospect.id });

      const res = await api().get('/api/knowledge/corpus').set(bearer(v.token)).expect(200);
      const c = res.body;
      expect(c.userId).toBe(v.user.id);
      expect(new Date(c.generatedAt).toISOString()).toBe(c.generatedAt);
      expect(c.deletedIds).toEqual([]);
      const byId = Object.fromEntries(c.items.map((i: { id: string }) => [i.id, i]));
      expect(Object.keys(byId).sort()).toEqual([`activity:${activity.id}`, `doc:${doc.id}`, `project:${project.id}`, `prospect:${prospect.id}`, `task:${task.id}`].sort());

      const act = byId[`activity:${activity.id}`];
      expect(act).toMatchObject({ sourceType: 'activity', entityId: activity.id });
      expect(act.metadata).toMatchObject({ prospectId: prospect.id, prospectName: 'Sarah Chen', kind: 'call', stage: 'proposal' });
      expect(act.metadata.occurredAt).toBe(activity.occurredAt);
      expect(act.text).toContain('Promised revised SOW by Friday');

      expect(byId[`prospect:${prospect.id}`].metadata).toMatchObject({ stage: 'proposal', tags: ['saas'] });
      expect(byId[`prospect:${prospect.id}`].text).toContain('Wants SSO.');
      expect(byId[`task:${task.id}`].metadata).toMatchObject({ projectName: 'Acme portal', prospectName: 'Sarah Chen', tags: ['docs'] });
      expect(byId[`doc:${doc.id}`].metadata).toMatchObject({ kind: 'contract', prospectName: 'Sarah Chen' });
      expect(byId[`doc:${doc.id}`].title).toBe('Acme SOW');
      expect(byId[`project:${project.id}`].metadata).toMatchObject({ prospectName: 'Sarah Chen', projectName: 'Acme portal' });
      for (const item of c.items) expect(typeof item.updatedAt).toBe('string');
    });

    it('supports incremental sync with since + tombstones (including cascades)', async () => {
      const post = (p: string, body: object) => api().post(p).set(bearer(v.token)).send(body).expect(201).then((r) => r.body);
      const doomed = await post('/api/prospects', { name: 'Doomed Corp' });
      const act = await post(`/api/prospects/${doomed.id}/activities`, { type: 'email', content: 'hi' });
      const parent = await post('/api/tasks', { title: 'Parent task' });
      const child = await post('/api/tasks', { title: 'Child task', parentId: parent.id });
      const project = await post('/api/projects', { name: 'Throwaway' });
      const doc = await post('/api/knowledge', { title: 'Old doc', content: 'old' });

      await sleep(5_600); // past the 5 s overlap window the corpus keeps for in-flight writes
      const first = (await api().get('/api/knowledge/corpus').set(bearer(v.token)).expect(200)).body;
      const since = first.generatedAt;
      const quiet = (await api().get(`/api/knowledge/corpus?since=${encodeURIComponent(since)}`).set(bearer(v.token)).expect(200)).body;
      expect(quiet.items).toEqual([]);
      expect(quiet.deletedIds).toEqual([]);

      const fresh = await post('/api/knowledge', { title: 'New doc', content: 'new' });
      await api().delete(`/api/prospects/${doomed.id}`).set(bearer(v.token)).expect(200);
      await api().delete(`/api/tasks/${parent.id}`).set(bearer(v.token)).expect(200);
      await api().delete(`/api/projects/${project.id}`).set(bearer(v.token)).expect(200);
      await api().delete(`/api/knowledge/${doc.id}`).set(bearer(v.token)).expect(200);

      const delta = (await api().get(`/api/knowledge/corpus?since=${encodeURIComponent(since)}`).set(bearer(v.token)).expect(200)).body;
      expect(delta.items.map((i: { id: string }) => i.id)).toEqual([`doc:${fresh.id}`]);
      expect(delta.deletedIds.sort()).toEqual(
        [`prospect:${doomed.id}`, `activity:${act.id}`, `task:${parent.id}`, `task:${child.id}`, `project:${project.id}`, `doc:${doc.id}`].sort(),
      );
      // a full sync never lists deletions
      const full = (await api().get('/api/knowledge/corpus').set(bearer(v.token)).expect(200)).body;
      expect(full.deletedIds).toEqual([]);
      expect(full.items.find((i: { id: string }) => i.id === `prospect:${doomed.id}`)).toBeUndefined();
      await api().get('/api/knowledge/corpus?since=yesterday').set(bearer(v.token)).expect(400);
    });

    it('re-emits items whose linked prospect/project changed name', async () => {
      const post = (p: string, body: object) => api().post(p).set(bearer(v.token)).send(body).expect(201).then((r) => r.body);
      const pr = await post('/api/prospects', { name: 'Rename Me' });
      const t = await post('/api/tasks', { title: 'Linked to rename', prospectId: pr.id });
      await sleep(5_600);
      const since = (await api().get('/api/knowledge/corpus').set(bearer(v.token)).expect(200)).body.generatedAt;
      await api().patch(`/api/prospects/${pr.id}`).set(bearer(v.token)).send({ name: 'Renamed Prospect' }).expect(200);
      const delta = (await api().get(`/api/knowledge/corpus?since=${encodeURIComponent(since)}`).set(bearer(v.token)).expect(200)).body;
      const task = delta.items.find((i: { id: string }) => i.id === `task:${t.id}`);
      expect(task.metadata.prospectName).toBe('Renamed Prospect');
    });
  });
});
