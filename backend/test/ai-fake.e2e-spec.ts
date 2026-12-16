import { request as httpRequest } from 'http';
import { AddressInfo } from 'net';
import { App, bearer, createApp, FakeAiService, http, registerUser, sleep, sseEvents, TestUser } from './helpers';

const frame = (e: object) => `data: ${JSON.stringify(e)}\n\n`;

/** What the fake agent streams for a plain message (pieces written separately, with a ping). */
const CHAT_CHUNKS = [
  frame({ type: 'start', provider: 'claude', model: 'fake-model' }),
  ': ping\n\n',
  frame({ type: 'status', text: 'Looking at your tasks…' }),
  frame({ type: 'tool_call', id: 't1', name: 'list_tasks', input: { includeDone: 'false' } }),
  frame({ type: 'tool_result', id: 't1', name: 'list_tasks', ok: true, summary: '3 tasks' }),
  frame({ type: 'sources', items: [{ ref: 1, title: 'Rate card', sourceType: 'doc', entityId: 'x', snippet: '$95/h', score: 0.9 }] }),
  'data: {"type":"text","del', // split mid-event on purpose
  'ta":"You have 3 tasks "}\n\n',
  frame({ type: 'text', delta: 'café ☕ [1]' }),
  frame({ type: 'done' }),
];

const CONFIRM_CHUNKS = [
  frame({ type: 'start', provider: 'claude', model: 'fake-model' }),
  frame({ type: 'text', delta: 'I can delete it once you confirm.' }),
  frame({ type: 'confirm', id: 'call_123', name: 'delete_task', input: { taskId: 'abc' }, summary: 'Delete task “Old thing”' }),
  frame({ type: 'done' }),
];

describe('AI routes against a fake AI service (e2e)', () => {
  let app: App;
  let fake: FakeAiService;
  let u: TestUser;
  let health: { status: string; aiEnabled: boolean; providers: string[]; primary: string | null } = { status: 'ok', aiEnabled: true, providers: ['claude', 'groq'], primary: 'claude' };
  const api = () => http(app);

  const streamChunks = async (res: import('http').ServerResponse, chunks: string[]) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    for (const c of chunks) {
      res.write(c);
      await sleep(5);
    }
    res.end();
  };

  beforeAll(async () => {
    fake = await new FakeAiService().start();
    fake.on('GET /health', (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(health));
    });
    fake.on('POST /v1/agent/chat', async (_req, res, body) => {
      if (body.actionDecision) {
        const approved = body.actionDecision.approved;
        await streamChunks(res, [
          frame({ type: 'tool_result', id: body.pendingAction.id, name: body.pendingAction.name, ok: approved, summary: approved ? 'Deleted' : 'Skipped' }),
          frame({ type: 'text', delta: approved ? 'Done, it is deleted.' : 'OK, I left it alone.' }),
          frame({ type: 'done' }),
        ]);
        return;
      }
      const last = body.messages[body.messages.length - 1]?.content ?? '';
      if (/delete/i.test(last)) return streamChunks(res, CONFIRM_CHUNKS);
      if (/explode/i.test(last)) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ detail: { error: 'AI_FAILED', message: 'Provider exploded' } }));
        return;
      }
      if (/hangup/i.test(last)) {
        res.socket?.destroy();
        return;
      }
      if (/truncate/i.test(last)) return streamChunks(res, [frame({ type: 'text', delta: 'partial' })]);
      if (/forever/i.test(last)) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(frame({ type: 'start', provider: 'claude', model: 'fake-model' }));
        const timer = setInterval(() => res.write(': ping\n\n'), 20);
        res.on('close', () => {
          clearInterval(timer);
          fake.closedStreams += 1;
        });
        return;
      }
      return streamChunks(res, CHAT_CHUNKS);
    });
    fake.json('POST /v1/briefing', 200, { greeting: 'Good morning', summary: 'Busy day', focus: [], warnings: [] });
    fake.json('POST /v1/draft-email', 200, { subject: 'Hello', body: 'Hi there' });
    fake.json('POST /v1/tasks/breakdown', 200, { subtasks: [{ title: 'Step 1', estimateMinutes: 30 }], created: [] });
    fake.json('POST /v1/insights/prospect', 404, { detail: { error: 'NOT_FOUND', message: 'Prospect not found in AI service' } });
    fake.json('GET /v1/rag/stats', 200, { documents: 12, chunks: 40, lastSyncAt: null });
    fake.json('POST /v1/rag/search', 200, { results: [{ ref: 1, title: 'Rate card', score: 0.8 }] });
    fake.json('POST /v1/rag/reindex', 200, { ok: true, chunks: 40 });
    fake.json('POST /v1/rag/sync', 200, { ok: true });

    app = await createApp({ AI_SERVICE_URL: fake.url, AI_SERVICE_KEY: 'test-internal-key', AI_STATUS_CACHE_MS: '0', RAG_SYNC_DEBOUNCE_MS: '40' });
    await app.listen(0, '127.0.0.1');
    u = await registerUser(app, { name: 'Casey Fake', timezone: 'Europe/Berlin' });
  });

  afterAll(async () => {
    await app.close();
    await fake.stop();
    process.env.AI_STATUS_CACHE_MS = '';
  });

  beforeEach(() => {
    health = { status: 'ok', aiEnabled: true, providers: ['claude', 'groq'], primary: 'claude' };
  });

  describe('status & health', () => {
    it('reports the AI service status', async () => {
      expect((await api().get('/api/ai/status').set(bearer(u.token)).expect(200)).body).toEqual({ enabled: true, providers: ['claude', 'groq'], primary: 'claude' });
      expect((await api().get('/api/health').expect(200)).body).toEqual({ status: 'ok', ai: { enabled: true } });
    });

    it('reports disabled when the service has no provider keys', async () => {
      health = { status: 'ok', aiEnabled: false, providers: [], primary: null };
      expect((await api().get('/api/ai/status').set(bearer(u.token)).expect(200)).body).toEqual({ enabled: false, providers: [], primary: null });
      const chat = await api().post('/api/ai/chat').set(bearer(u.token)).send({ message: 'hi' }).expect(503);
      expect(chat.body).toEqual({ statusCode: 503, message: 'AI is not configured', error: 'AI_DISABLED' });
      await api().post('/api/ai/briefing').set(bearer(u.token)).expect(503);
    });
  });

  describe('chat streaming', () => {
    let conversationId: string;
    let firstResponse: import('superagent').Response;

    it('streams SSE: conversation first, then the AI bytes unchanged', async () => {
      const before = fake.find('/v1/agent/chat').length;
      firstResponse = await api()
        .post('/api/ai/chat')
        .set(bearer(u.token))
        .send({ message: 'What is on my plate today? '.repeat(4), context: { page: '/tasks' } })
        .buffer(true)
        .parse((res, cb) => {
          let data = '';
          res.setEncoding('utf8');
          res.on('data', (c: string) => (data += c));
          res.on('end', () => cb(null, data));
        })
        .expect(200);
      expect(firstResponse.headers['content-type']).toMatch(/^text\/event-stream/);
      expect(firstResponse.headers['cache-control']).toBe('no-cache, no-transform');
      expect(firstResponse.headers['x-accel-buffering']).toBe('no');
      expect(firstResponse.headers['content-encoding']).toBeUndefined();
      const text = firstResponse.body as string;
      const first = text.slice(0, text.indexOf('\n\n') + 2);
      const firstEvent = JSON.parse(first.slice('data: '.length));
      expect(firstEvent).toEqual({ type: 'conversation', conversationId: expect.any(String), messageId: expect.any(String) });
      conversationId = firstEvent.conversationId;
      expect(text.slice(first.length)).toBe(CHAT_CHUNKS.join(''));
      expect(text).toContain(': ping\n\n');
      expect(fake.find('/v1/agent/chat').length).toBe(before + 1);
    });

    it('forwards the caller token, internal key, history, profile and context', async () => {
      const req = fake.last('/v1/agent/chat')!;
      expect(req.headers['x-internal-key']).toBe('test-internal-key');
      expect(req.body.userToken).toBe(u.token);
      expect(req.body.messages).toEqual([{ role: 'user', content: 'What is on my plate today? '.repeat(4).trim() }]);
      expect(req.body.user).toEqual({ name: 'Casey Fake', timezone: 'Europe/Berlin', currency: 'USD', hourlyRate: 50 });
      expect(req.body.context).toEqual({ page: '/tasks' });
      expect(req.body.pendingAction).toBeUndefined();
    });

    it('persists the user turn and the assistant text + events', async () => {
      const list = await api().get('/api/ai/conversations').set(bearer(u.token)).expect(200);
      const conv = list.body.find((c: { id: string }) => c.id === conversationId);
      expect(conv.title.length).toBeLessThanOrEqual(61);
      expect(conv.title.startsWith('What is on my plate today?')).toBe(true);
      const detail = await api().get(`/api/ai/conversations/${conversationId}`).set(bearer(u.token)).expect(200);
      expect(detail.body.messages).toHaveLength(2);
      const [userMsg, assistant] = detail.body.messages;
      expect(userMsg).toMatchObject({ role: 'user', conversationId, events: [] });
      expect(assistant).toMatchObject({ role: 'assistant', content: 'You have 3 tasks café ☕ [1]' });
      expect(assistant.events.map((e: { type: string }) => e.type)).toEqual(['start', 'status', 'tool_call', 'tool_result', 'sources']);
      expect(assistant.events[4].items[0].title).toBe('Rate card');
    });

    it('sends prior turns as plain-text history on the next message', async () => {
      await api().post('/api/ai/chat').set(bearer(u.token)).send({ conversationId, message: 'And tomorrow?' }).expect(200);
      const req = fake.last('/v1/agent/chat')!;
      expect(req.body.messages).toEqual([
        { role: 'user', content: 'What is on my plate today? '.repeat(4).trim() },
        { role: 'assistant', content: 'You have 3 tasks café ☕ [1]' },
        { role: 'user', content: 'And tomorrow?' },
      ]);
      const list = await api().get('/api/ai/conversations').set(bearer(u.token)).expect(200);
      expect(list.body[0].id).toBe(conversationId); // bumped to the top
    });

    it('handles a confirmation round-trip: 409 on a wrong id, approve once, then 409', async () => {
      const res = await api().post('/api/ai/chat').set(bearer(u.token)).send({ message: 'Please delete the old task' }).expect(200);
      const events = sseEvents(res.text);
      const convId = events[0].conversationId;
      expect(events.map((e) => e.type)).toEqual(['conversation', 'start', 'text', 'confirm', 'done']);

      const wrong = await api().post('/api/ai/chat').set(bearer(u.token)).send({ conversationId: convId, action: { id: 'nope', approved: true } }).expect(409);
      expect(wrong.body).toMatchObject({ statusCode: 409, error: 'Conflict' });
      await api().post('/api/ai/chat').set(bearer(u.token)).send({ action: { id: 'call_123', approved: true } }).expect(400);

      const ok = await api().post('/api/ai/chat').set(bearer(u.token)).send({ conversationId: convId, action: { id: 'call_123', approved: true } }).expect(200);
      expect(sseEvents(ok.text).map((e) => e.type)).toEqual(['conversation', 'tool_result', 'text', 'done']);
      const req = fake.last('/v1/agent/chat')!;
      expect(req.body.pendingAction).toEqual({ id: 'call_123', name: 'delete_task', input: { taskId: 'abc' } });
      expect(req.body.actionDecision).toEqual({ id: 'call_123', approved: true });
      expect(req.body.userToken).toBe(u.token);
      expect(req.body.messages).toEqual([
        { role: 'user', content: 'Please delete the old task' },
        { role: 'assistant', content: 'I can delete it once you confirm.' },
      ]);

      const detail = await api().get(`/api/ai/conversations/${convId}`).set(bearer(u.token)).expect(200);
      expect(detail.body.messages.map((m: { role: string; content: string }) => `${m.role}:${m.content}`)).toEqual([
        'user:Please delete the old task',
        'assistant:I can delete it once you confirm.',
        'user:Approved: Delete task “Old thing”',
        'assistant:Done, it is deleted.',
      ]);
      expect(detail.body.messages[1].events.find((e: { type: string }) => e.type === 'confirm')).toMatchObject({ id: 'call_123', name: 'delete_task' });

      await api().post('/api/ai/chat').set(bearer(u.token)).send({ conversationId: convId, action: { id: 'call_123', approved: true } }).expect(409);
    });

    it('stores "Cancelled: …" for a rejected action; a new message supersedes a pending one', async () => {
      const first = sseEvents((await api().post('/api/ai/chat').set(bearer(u.token)).send({ message: 'delete it' }).expect(200)).text);
      const convId = first[0].conversationId;
      await api().post('/api/ai/chat').set(bearer(u.token)).send({ conversationId: convId, action: { id: 'call_123', approved: false } }).expect(200);
      expect(fake.last('/v1/agent/chat')!.body.actionDecision).toEqual({ id: 'call_123', approved: false });
      const detail = await api().get(`/api/ai/conversations/${convId}`).set(bearer(u.token)).expect(200);
      expect(detail.body.messages[2].content).toBe('Cancelled: Delete task “Old thing”');
      expect(detail.body.messages[3].content).toBe('OK, I left it alone.');

      const second = sseEvents((await api().post('/api/ai/chat').set(bearer(u.token)).send({ message: 'delete another' }).expect(200)).text);
      const conv2 = second[0].conversationId;
      await api().post('/api/ai/chat').set(bearer(u.token)).send({ conversationId: conv2, message: 'never mind, what time is it?' }).expect(200);
      await api().post('/api/ai/chat').set(bearer(u.token)).send({ conversationId: conv2, action: { id: 'call_123', approved: true } }).expect(409);
    });

    it('turns an upstream error before streaming into error + done events', async () => {
      const res = await api().post('/api/ai/chat').set(bearer(u.token)).send({ message: 'explode please' }).expect(200);
      const events = sseEvents(res.text);
      expect(events.map((e) => e.type)).toEqual(['conversation', 'error', 'done']);
      expect(events[1].message).toBe('Provider exploded');
      const detail = await api().get(`/api/ai/conversations/${events[0].conversationId}`).set(bearer(u.token)).expect(200);
      expect(detail.body.messages[1]).toMatchObject({ role: 'assistant', content: '', events: [{ type: 'error', message: 'Provider exploded' }] });
    });

    it('turns a dropped connection or a stream without done into error + done', async () => {
      const hang = sseEvents((await api().post('/api/ai/chat').set(bearer(u.token)).send({ message: 'hangup' }).expect(200)).text);
      expect(hang.map((e) => e.type)).toEqual(['conversation', 'error', 'done']);
      const cut = sseEvents((await api().post('/api/ai/chat').set(bearer(u.token)).send({ message: 'truncate' }).expect(200)).text);
      expect(cut.map((e) => e.type)).toEqual(['conversation', 'text', 'error', 'done']);
    });

    it('aborts the upstream request when the client disconnects, and keeps what streamed', async () => {
      const port = (app.getHttpServer().address() as AddressInfo).port;
      const closedBefore = fake.closedStreams;
      const convId = await new Promise<string>((resolve, reject) => {
        const req = httpRequest(
          { host: '127.0.0.1', port, path: '/api/ai/chat', method: 'POST', headers: { ...bearer(u.token), 'Content-Type': 'application/json' } },
          (res) => {
            let data = '';
            res.setEncoding('utf8');
            res.on('data', (c: string) => {
              data += c;
              if (data.includes('"type":"start"')) {
                const id = JSON.parse(data.slice(6, data.indexOf('\n\n'))).conversationId;
                req.destroy();
                resolve(id);
              }
            });
          },
        );
        req.on('error', () => undefined);
        req.end(JSON.stringify({ message: 'stream forever' }));
        setTimeout(() => reject(new Error('no start event')), 5000).unref();
      });
      for (let i = 0; i < 50 && fake.closedStreams === closedBefore; i++) await sleep(20);
      expect(fake.closedStreams).toBe(closedBefore + 1);
      await sleep(50);
      const detail = await api().get(`/api/ai/conversations/${convId}`).set(bearer(u.token)).expect(200);
      expect(detail.body.messages.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant']);
      expect(detail.body.messages[1].events[0]).toMatchObject({ type: 'start' });
    });

    it('scopes conversations to their owner and deletes them', async () => {
      const other = await registerUser(app);
      await api().get(`/api/ai/conversations/${conversationId}`).set(bearer(other.token)).expect(404);
      await api().delete(`/api/ai/conversations/${conversationId}`).set(bearer(other.token)).expect(404);
      await api().post('/api/ai/chat').set(bearer(other.token)).send({ conversationId, message: 'hijack' }).expect(404);
      expect((await api().get('/api/ai/conversations').set(bearer(other.token)).expect(200)).body).toEqual([]);
      await api().delete(`/api/ai/conversations/${conversationId}`).set(bearer(u.token)).expect(200, { ok: true });
      await api().get(`/api/ai/conversations/${conversationId}`).set(bearer(u.token)).expect(404);
    });
  });

  describe('JSON features', () => {
    let taskId: string;
    let prospectId: string;
    beforeAll(async () => {
      taskId = (await api().post('/api/tasks').set(bearer(u.token)).send({ title: 'Launch site' }).expect(201)).body.id;
      prospectId = (await api().post('/api/prospects').set(bearer(u.token)).send({ name: 'Feature P' }).expect(201)).body.id;
    });

    it('proxies briefing, breakdown and draft-email with the user token and profile', async () => {
      expect((await api().post('/api/ai/briefing').set(bearer(u.token)).expect(200)).body).toMatchObject({ greeting: 'Good morning' });
      expect(fake.last('/v1/briefing')!.body).toEqual({ userToken: u.token, user: { name: 'Casey Fake', timezone: 'Europe/Berlin', currency: 'USD', hourlyRate: 50 } });
      expect(fake.last('/v1/briefing')!.headers['x-internal-key']).toBe('test-internal-key');

      expect((await api().post(`/api/ai/tasks/${taskId}/breakdown`).set(bearer(u.token)).send({ create: true }).expect(200)).body.subtasks).toHaveLength(1);
      expect(fake.last('/v1/tasks/breakdown')!.body).toEqual({ userToken: u.token, taskId, create: true });
      await api().post(`/api/ai/tasks/${taskId}/breakdown`).set(bearer(u.token)).send({}).expect(200);
      expect(fake.last('/v1/tasks/breakdown')!.body.create).toBe(false);

      expect((await api().post('/api/ai/draft-email').set(bearer(u.token)).send({ prospectId, purpose: 'follow_up', notes: 'mention SSO' }).expect(200)).body).toEqual({ subject: 'Hello', body: 'Hi there' });
      expect(fake.last('/v1/draft-email')!.body).toMatchObject({ userToken: u.token, prospectId, purpose: 'follow_up', notes: 'mention SSO' });
    });

    it('checks entity ownership before calling the AI service', async () => {
      const n = fake.requests.length;
      await api().post('/api/ai/tasks/00000000-0000-4000-8000-000000000000/breakdown').set(bearer(u.token)).send({}).expect(404);
      await api().post('/api/ai/insights/prospect/00000000-0000-4000-8000-000000000000').set(bearer(u.token)).expect(404);
      await api().post('/api/ai/draft-email').set(bearer(u.token)).send({ prospectId: '00000000-0000-4000-8000-000000000000', purpose: 'intro' }).expect(404);
      await api().post('/api/ai/draft-email').set(bearer(u.token)).send({ prospectId, purpose: 'spam' }).expect(400);
      // Background RAG syncs (debounced from the writes in beforeAll) may land in this window; they are not feature calls.
      expect(fake.requests.slice(n).filter((r) => r.path !== '/health' && r.path !== '/v1/rag/sync')).toEqual([]);
    });

    it('maps AI service errors to the backend error shape, keeping the status', async () => {
      const nf = await api().post(`/api/ai/insights/prospect/${prospectId}`).set(bearer(u.token)).expect(404);
      expect(nf.body).toEqual({ statusCode: 404, message: 'Prospect not found in AI service', error: 'NOT_FOUND' });
      expect(fake.last('/v1/insights/prospect')!.body).toEqual({ userToken: u.token, prospectId });

      fake.json('POST /v1/briefing', 502, { detail: { error: 'AI_FAILED', message: 'All providers failed' } });
      expect((await api().post('/api/ai/briefing').set(bearer(u.token)).expect(502)).body).toEqual({ statusCode: 502, message: 'All providers failed', error: 'AI_FAILED' });
      fake.json('POST /v1/briefing', 503, { detail: { error: 'AI_DISABLED', message: 'No provider' } });
      expect((await api().post('/api/ai/briefing').set(bearer(u.token)).expect(503)).body).toEqual({ statusCode: 503, message: 'AI is not configured', error: 'AI_DISABLED' });
      fake.json('POST /v1/briefing', 401, { detail: { error: 'UNAUTHORIZED', message: 'Bad internal key' } });
      expect((await api().post('/api/ai/briefing').set(bearer(u.token)).expect(502)).body.error).toBe('AI_AUTH_FAILED');
      fake.json('POST /v1/briefing', 200, { greeting: 'Good morning', summary: 'Busy day', focus: [], warnings: [] });
    });
  });

  describe('RAG proxy', () => {
    it('proxies stats with X-User-Token, search and reindex with userToken', async () => {
      expect((await api().get('/api/ai/rag/stats').set(bearer(u.token)).expect(200)).body).toMatchObject({ documents: 12 });
      const stats = fake.last('/v1/rag/stats')!;
      expect(stats.headers['x-user-token']).toBe(u.token);
      expect(stats.headers['x-internal-key']).toBe('test-internal-key');

      const prospect = (await api().post('/api/prospects').set(bearer(u.token)).send({ name: 'RAG P' }).expect(201)).body;
      await api().post('/api/ai/rag/search').set(bearer(u.token)).send({ query: 'rate for Acme', k: 5, sourceTypes: ['doc', 'activity'], prospectId: prospect.id }).expect(200);
      expect(fake.last('/v1/rag/search')!.body).toEqual({ userToken: u.token, query: 'rate for Acme', k: 5, sourceTypes: ['doc', 'activity'], prospectId: prospect.id });
      await api().post('/api/ai/rag/search').set(bearer(u.token)).send({ query: 'x', sourceTypes: ['email'] }).expect(400);
      await api().post('/api/ai/rag/search').set(bearer(u.token)).send({ query: 'x', k: 50 }).expect(400);

      expect((await api().post('/api/ai/rag/reindex').set(bearer(u.token)).expect(200)).body).toEqual({ ok: true, chunks: 40 });
      expect(fake.last('/v1/rag/reindex')!.body).toEqual({ userToken: u.token });
    });

    it('works while the LLM is disabled, and maps RAG_DISABLED to 503', async () => {
      health = { status: 'ok', aiEnabled: false, providers: [], primary: null };
      await api().post('/api/ai/rag/search').set(bearer(u.token)).send({ query: 'rates' }).expect(200);
      fake.json('POST /v1/rag/search', 503, { detail: { error: 'RAG_DISABLED', message: 'Retrieval is turned off' } });
      expect((await api().post('/api/ai/rag/search').set(bearer(u.token)).send({ query: 'rates' }).expect(503)).body).toEqual({ statusCode: 503, message: 'Retrieval is turned off', error: 'RAG_DISABLED' });
      fake.json('POST /v1/rag/search', 200, { results: [] });
    });
  });

  describe('RAG freshness hook', () => {
    it('fires one debounced sync per burst of writes with the caller token', async () => {
      const v = await registerUser(app);
      await sleep(120);
      const before = fake.find('/v1/rag/sync').length;
      await api().post('/api/tasks').set(bearer(v.token)).send({ title: 'a' }).expect(201);
      await api().post('/api/prospects').set(bearer(v.token)).send({ name: 'b' }).expect(201);
      await api().post('/api/knowledge').set(bearer(v.token)).send({ title: 'c', content: 'd' }).expect(201);
      await sleep(250);
      const syncs = fake.find('/v1/rag/sync').slice(before);
      expect(syncs).toHaveLength(1);
      expect(syncs[0].body).toEqual({ userToken: v.token });
      expect(syncs[0].headers['x-internal-key']).toBe('test-internal-key');
    });

    it('does not sync on reads or failed writes', async () => {
      const v = await registerUser(app);
      await sleep(120);
      const before = fake.find('/v1/rag/sync').length;
      await api().get('/api/tasks').set(bearer(v.token)).expect(200);
      await api().post('/api/tasks').set(bearer(v.token)).send({ title: '' }).expect(400);
      await api().post('/api/time-entries/start').set(bearer(v.token)).send({}).expect(201);
      await sleep(200);
      expect(fake.find('/v1/rag/sync').slice(before)).toHaveLength(0);
    });

    it('syncs after deletes and activity logging', async () => {
      const v = await registerUser(app);
      const p = (await api().post('/api/prospects').set(bearer(v.token)).send({ name: 'x' }).expect(201)).body;
      await sleep(200);
      const before = fake.find('/v1/rag/sync').length;
      await api().post(`/api/prospects/${p.id}/activities`).set(bearer(v.token)).send({ type: 'note', content: 'n' }).expect(201);
      await sleep(200);
      await api().delete(`/api/prospects/${p.id}`).set(bearer(v.token)).expect(200);
      await sleep(200);
      expect(fake.find('/v1/rag/sync').slice(before)).toHaveLength(2);
    });
  });
});
