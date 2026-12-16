import { ChatService } from '../src/ai/chat.service';
import { App, bearer, createApp, FakeAiService, http, registerUser, sleep, TestUser } from './helpers';

const frame = (e: object) => `data: ${JSON.stringify(e)}\n\n`;

/** Reads an SSE body the way the web app does: blocks split on blank lines, unreadable events skipped. */
function clientEvents(text: string): any[] {
  const out: any[] = [];
  for (const block of text.replace(/\r\n?/g, '\n').split('\n\n')) {
    const data = block
      .split('\n')
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).replace(/^ /, ''))
      .join('\n');
    if (!data) continue;
    try {
      out.push(JSON.parse(data));
    } catch {
      /* skipped, like the web app's parser */
    }
  }
  return out;
}

describe('Agent stream: frames, persistence timing and message validation (e2e, round 9)', () => {
  let app: App;
  let fake: FakeAiService;
  let u: TestUser;
  const api = () => http(app);

  beforeAll(async () => {
    fake = await new FakeAiService().start();
    fake.json('GET /health', 200, { status: 'ok', aiEnabled: true, providers: ['claude'], primary: 'claude' });
    fake.json('POST /v1/rag/sync', 202, { status: 'scheduled' });
    fake.on('POST /v1/agent/chat', async (_req, res, body) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      if (body.actionDecision) {
        res.write(frame({ type: 'tool_result', id: body.pendingAction.id, name: body.pendingAction.name, ok: true, summary: 'Deleted' }));
        res.write(frame({ type: 'text', delta: 'Deleted.' }));
        res.end(frame({ type: 'done' }));
        return;
      }
      const last: string = body.messages[body.messages.length - 1]?.content ?? '';
      if (/cut/i.test(last)) {
        // The AI service dies in the middle of writing a frame.
        res.write(frame({ type: 'start', provider: 'claude', model: 'fake' }));
        res.write(frame({ type: 'text', delta: 'Half an ' }));
        res.write('data: {"type":"text","del');
        await sleep(20);
        res.socket?.destroy();
        return;
      }
      if (/unfinished/i.test(last)) {
        // A clean close, but inside a frame and without `done`.
        res.write(frame({ type: 'text', delta: 'Hello' }));
        res.end('data: {"type":"text","delta":" wor');
        return;
      }
      res.write(frame({ type: 'start', provider: 'claude', model: 'fake' }));
      res.write(frame({ type: 'text', delta: 'I can delete it once you confirm.' }));
      res.write(frame({ type: 'confirm', id: 'act-9', name: 'delete_task', input: { taskId: 'abc' }, summary: 'Delete task “Old”' }));
      res.end(frame({ type: 'done' }));
    });
    app = await createApp({ AI_SERVICE_URL: fake.url, AI_STATUS_CACHE_MS: '0' });
    u = await registerUser(app);
  });

  afterAll(async () => {
    await app.close();
    await fake.stop();
    process.env.AI_STATUS_CACHE_MS = '';
  });

  it('still delivers the error when the AI service dies in the middle of a frame', async () => {
    const res = await api().post('/api/ai/chat').set(bearer(u.token)).send({ message: 'cut me off' }).expect(200);
    const events = clientEvents(res.text);
    expect(events.map((e) => e.type)).toEqual(['conversation', 'start', 'text', 'error', 'done']);
    expect(events[3].message).toEqual(expect.any(String));
  });

  it('still delivers the error when the stream ends cleanly inside a frame without done', async () => {
    const res = await api().post('/api/ai/chat').set(bearer(u.token)).send({ message: 'unfinished answer' }).expect(200);
    const events = clientEvents(res.text);
    expect(events.map((e) => e.type)).toEqual(['conversation', 'text', 'error', 'done']);
    expect(events[2].message).toBe('The AI stream ended unexpectedly. Please try again.');
  });

  it('has the answer and the pending confirmation stored by the time the stream ends', async () => {
    const chat = app.get(ChatService) as unknown as { persist: (...args: unknown[]) => Promise<void> };
    const original = chat.persist.bind(chat);
    chat.persist = async (...args: unknown[]) => {
      await sleep(250); // a slow disk / busy database
      return original(...args);
    };
    try {
      const res = await api().post('/api/ai/chat').set(bearer(u.token)).send({ message: 'delete the old task' }).expect(200);
      const events = clientEvents(res.text);
      expect(events.map((e) => e.type)).toEqual(['conversation', 'start', 'text', 'confirm', 'done']);
      const convId = events[0].conversationId;

      // What the web app does right after the stream: reload the conversation / approve straight away.
      const detail = await api().get(`/api/ai/conversations/${convId}`).set(bearer(u.token)).expect(200);
      expect(detail.body.messages.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant']);
      const approve = await api().post('/api/ai/chat').set(bearer(u.token)).send({ conversationId: convId, action: { id: 'act-9', approved: true } });
      expect(approve.status).toBe(200);
      expect(clientEvents(approve.text).map((e) => e.type)).toEqual(['conversation', 'tool_result', 'text', 'done']);
    } finally {
      chat.persist = original;
    }
  });

  it('refuses a message of only whitespace without storing anything', async () => {
    const before = (await api().get('/api/ai/conversations').set(bearer(u.token)).expect(200)).body.length;
    const calls = fake.find('/v1/agent/chat').length;
    const res = await api().post('/api/ai/chat').set(bearer(u.token)).send({ message: '  \n\t ' }).expect(400);
    expect(JSON.stringify(res.body.message)).toContain('not counting surrounding spaces');
    expect((await api().get('/api/ai/conversations').set(bearer(u.token)).expect(200)).body.length).toBe(before);
    expect(fake.find('/v1/agent/chat').length).toBe(calls);
  });

  it('trims a normal message before storing and sending it', async () => {
    const res = await api().post('/api/ai/chat').set(bearer(u.token)).send({ message: '  delete the spare task \n' }).expect(200);
    const convId = clientEvents(res.text)[0].conversationId;
    expect(fake.last('/v1/agent/chat')!.body.messages.at(-1)).toEqual({ role: 'user', content: 'delete the spare task' });
    const detail = await api().get(`/api/ai/conversations/${convId}`).set(bearer(u.token)).expect(200);
    expect(detail.body.messages[0].content).toBe('delete the spare task');
  });
});
