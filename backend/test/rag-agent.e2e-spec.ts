import { SINCE_OVERLAP_MS } from '../src/knowledge/corpus.service';
import { App, bearer, createApp, FakeAiService, http, registerUser, sleep, sseEvents, TestUser } from './helpers';

const frame = (e: object) => `data: ${JSON.stringify(e)}\n\n`;

/**
 * Round 10 (bug fixes 5/10): the RAG corpus feed and the agent-loop issues left open by round 9
 * (regenerate storing the user message twice, confirmations counted by the AI rate limit, two turns at once
 * in one conversation).
 */
describe('RAG corpus and agent turns (e2e, round 10)', () => {
  let app: App;
  let fake: FakeAiService;
  let u: TestUser;
  const api = () => http(app);
  /** Messages whose turn the fake AI service holds open until released. */
  const gates = new Map<string, () => void>();

  beforeAll(async () => {
    fake = await new FakeAiService().start();
    fake.json('GET /health', 200, { status: 'ok', aiEnabled: true, providers: ['claude'], primary: 'claude' });
    fake.json('POST /v1/rag/sync', 202, { status: 'scheduled' });
    fake.on('POST /v1/agent/chat', async (_req, res, body) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      if (body.actionDecision) {
        res.write(frame({ type: 'tool_result', id: body.pendingAction.id, name: body.pendingAction.name, ok: true, summary: 'Deleted' }));
        res.end(frame({ type: 'done' }));
        return;
      }
      const last: string = body.messages[body.messages.length - 1]?.content ?? '';
      if (/^slow/.test(last)) {
        res.write(frame({ type: 'text', delta: 'Working on it' }));
        await new Promise<void>((resolve) => gates.set(last, resolve));
        res.end(frame({ type: 'done' }));
        return;
      }
      if (/delete/.test(last)) {
        res.write(frame({ type: 'text', delta: 'Confirm first.' }));
        res.end(frame({ type: 'confirm', id: `act-${Date.now()}`, name: 'delete_task', input: { taskId: 'x' }, summary: 'Delete task' }) + frame({ type: 'done' }));
        return;
      }
      res.write(frame({ type: 'text', delta: `Answer to: ${last}` }));
      res.end(frame({ type: 'done' }));
    });
    app = await createApp({ AI_SERVICE_URL: fake.url, AI_STATUS_CACHE_MS: '0', AI_RATE_LIMIT: '4' });
    u = await registerUser(app);
  });

  afterAll(async () => {
    for (const release of gates.values()) release();
    await app.close();
    await fake.stop();
    process.env.AI_STATUS_CACHE_MS = '';
  });

  const messages = async (convId: string, token = u.token) =>
    (await api().get(`/api/ai/conversations/${convId}`).set(bearer(token)).expect(200)).body.messages as { id: string; role: string; content: string }[];

  describe('corpus', () => {
    it('re-sends a subtask when its parent task is renamed (the parent title is in its text)', async () => {
      const parent = (await api().post('/api/tasks').set(bearer(u.token)).send({ title: 'Website launch' }).expect(201)).body;
      const sub = (await api().post('/api/tasks').set(bearer(u.token)).send({ title: 'Write copy', parentId: parent.id }).expect(201)).body;
      const first = (await api().get('/api/knowledge/corpus').set(bearer(u.token)).expect(200)).body;
      expect(first.items.find((i: { entityId: string }) => i.entityId === sub.id).text).toContain('Subtask of: Website launch');

      await sleep(1_100);
      const renamedAt = Date.now();
      await api().patch(`/api/tasks/${parent.id}`).set(bearer(u.token)).send({ title: 'Shop relaunch' }).expect(200);
      // A watermark whose window (minus the 5 s overlap) starts after the subtask was last saved but before the rename.
      const watermark = new Date(renamedAt + SINCE_OVERLAP_MS - 300).toISOString();
      const delta = (await api().get('/api/knowledge/corpus').query({ since: watermark }).set(bearer(u.token)).expect(200)).body;
      const ids = delta.items.map((i: { entityId: string }) => i.entityId);
      expect(ids).toContain(sub.id);
      expect(delta.items.find((i: { entityId: string }) => i.entityId === sub.id).text).toContain('Subtask of: Shop relaunch');
      expect(ids).toContain(parent.id);
      // With a watermark after both writes nothing is re-sent.
      const since = new Date(Date.now() + SINCE_OVERLAP_MS + 1_000).toISOString();
      const later = (await api().get('/api/knowledge/corpus').query({ since }).set(bearer(u.token)).expect(200)).body;
      expect(later.items.map((i: { entityId: string }) => i.entityId)).not.toContain(sub.id);
    });

    it('answers 400, not 500, for a `since` the server cannot read', async () => {
      for (const since of ['2026-W51-3', '2026-350', 'yesterday']) {
        const res = await api().get('/api/knowledge/corpus').query({ since }).set(bearer(u.token));
        expect(res.status).toBe(400);
      }
      await api().get('/api/knowledge/corpus').query({ since: '2026-12-16T10:00:00.000Z' }).set(bearer(u.token)).expect(200);
    });
  });

  describe('agent turns', () => {
    it('regenerate reuses the stored user message and replaces the answer instead of storing the message again', async () => {
      const u = await registerUser(app);
      const first = sseEvents((await api().post('/api/ai/chat').set(bearer(u.token)).send({ message: 'What is my rate?' }).expect(200)).text);
      const convId = first[0].conversationId;
      const answerId = first[0].messageId;
      expect((await messages(convId, u.token)).map((m) => m.role)).toEqual(['user', 'assistant']);

      const again = sseEvents(
        (await api().post('/api/ai/chat').set(bearer(u.token)).send({ conversationId: convId, message: 'What is my rate?', retryOf: answerId }).expect(200)).text,
      );
      const stored = await messages(convId, u.token);
      expect(stored.map((m) => [m.role, m.content])).toEqual([
        ['user', 'What is my rate?'],
        ['assistant', 'Answer to: What is my rate?'],
      ]);
      expect(stored[1].id).toBe(again[0].messageId);
      // The agent saw the question once.
      const sent = fake.find('/v1/agent/chat').at(-1)!.body.messages as { role: string; content: string }[];
      expect(sent.filter((m) => m.content === 'What is my rate?')).toHaveLength(1);
    });

    it('a retry that no longer matches the end of the conversation is stored as a new message', async () => {
      const u = await registerUser(app);
      const first = sseEvents((await api().post('/api/ai/chat').set(bearer(u.token)).send({ message: 'Hello' }).expect(200)).text);
      const convId = first[0].conversationId;
      await api().post('/api/ai/chat').set(bearer(u.token)).send({ conversationId: convId, message: 'Second' }).expect(200);
      // retryOf names the first answer, which is no longer the last one: nothing is deleted.
      await api().post('/api/ai/chat').set(bearer(u.token)).send({ conversationId: convId, message: 'Hello', retryOf: first[0].messageId }).expect(200);
      expect((await messages(convId, u.token)).map((m) => m.content)).toEqual(['Hello', 'Answer to: Hello', 'Second', 'Answer to: Second', 'Hello', 'Answer to: Hello']);
    });

    it('does not count approving or cancelling a confirmation against the AI rate limit', async () => {
      const v = await registerUser(app);
      const first = sseEvents((await api().post('/api/ai/chat').set(bearer(v.token)).send({ message: 'delete the old task' }).expect(200)).text);
      const convId = first[0].conversationId;
      const confirm = first.find((e) => e.type === 'confirm');
      await api().post('/api/ai/chat').set(bearer(v.token)).send({ conversationId: convId, message: 'delete another one' }).expect(200);
      await api().post('/api/ai/chat').set(bearer(v.token)).send({ conversationId: convId, message: 'delete yet another' }).expect(200);
      const third = sseEvents((await api().post('/api/ai/chat').set(bearer(v.token)).send({ conversationId: convId, message: 'delete a third' }).expect(200)).text);
      expect(confirm).toBeDefined();
      // The budget (4) is used up by messages…
      const limited = await api().post('/api/ai/chat').set(bearer(v.token)).send({ conversationId: convId, message: 'one more' });
      expect(limited.status).toBe(429);
      // …but the pending confirmation can still be answered.
      const pending = third.find((e) => e.type === 'confirm');
      const approve = await api().post('/api/ai/chat').set(bearer(v.token)).send({ conversationId: convId, action: { id: pending.id, approved: true } });
      expect(approve.status).toBe(200);
      expect(sseEvents(approve.text).map((e) => e.type)).toEqual(['conversation', 'tool_result', 'done']);
    });

    it('refuses a second turn in a conversation while one is running, and runs it once the first has finished', async () => {
      const w = await registerUser(app);
      const first = sseEvents((await api().post('/api/ai/chat').set(bearer(w.token)).send({ message: 'Hi' }).expect(200)).text);
      const convId = first[0].conversationId;

      const slow = api().post('/api/ai/chat').set(bearer(w.token)).send({ conversationId: convId, message: 'slow one' }).then((r) => r);
      for (let i = 0; i < 100 && !gates.has('slow one'); i++) await sleep(10);
      expect(gates.has('slow one')).toBe(true);

      // Another tab sends while the reply is still being written: it waits a moment, then gets 409 and nothing is stored.
      const started = Date.now();
      const busy = await api().post('/api/ai/chat').set(bearer(w.token)).send({ conversationId: convId, message: 'from the other tab' });
      expect(busy.status).toBe(409);
      expect(busy.body.error).toBe('CONVERSATION_BUSY');
      expect(Date.now() - started).toBeGreaterThanOrEqual(2_500);

      gates.get('slow one')!();
      await slow;
      const after = await api().post('/api/ai/chat').set(bearer(w.token)).send({ conversationId: convId, message: 'from the other tab' });
      expect(after.status).toBe(200);
      expect((await messages(convId, w.token)).map((m) => [m.role, m.content])).toEqual([
        ['user', 'Hi'],
        ['assistant', 'Answer to: Hi'],
        ['user', 'slow one'],
        ['assistant', 'Working on it'],
        ['user', 'from the other tab'],
        ['assistant', 'Answer to: from the other tab'],
      ]);
    }, 15_000);

    it('a turn sent just after the running one ends waits for it instead of failing', async () => {
      const w = await registerUser(app);
      const first = sseEvents((await api().post('/api/ai/chat').set(bearer(w.token)).send({ message: 'Hi' }).expect(200)).text);
      const convId = first[0].conversationId;
      const slow = api().post('/api/ai/chat').set(bearer(w.token)).send({ conversationId: convId, message: 'slow two' }).then((r) => r);
      for (let i = 0; i < 100 && !gates.has('slow two'); i++) await sleep(10);
      const next = api().post('/api/ai/chat').set(bearer(w.token)).send({ conversationId: convId, message: 'right after' }).then((r) => r);
      await sleep(200);
      gates.get('slow two')!();
      expect((await slow).status).toBe(200);
      expect((await next).status).toBe(200);
      expect((await messages(convId, w.token)).map((m) => m.content)).toEqual(['Hi', 'Answer to: Hi', 'slow two', 'Working on it', 'right after', 'Answer to: right after']);
    }, 15_000);
  });
});
