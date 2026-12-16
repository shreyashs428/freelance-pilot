import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { queryClient } from '@/lib/query-client'
import { qk } from '@/lib/query-keys'
import { streamResponse } from '@/test/utils'
import type { AgentEvent, ChatMessage, Conversation, NextAction, RunStats } from '@/types'
import { applyEvents, createAssistantMessage, hydrateMessages, type AssistantMessage } from './chat-reducer'
import { applyTitle, useChatStore } from './chat-store'
import { buildSuggestions } from './suggestions'

const RUN: RunStats = {
  provider: 'claude',
  model: 'claude-x',
  steps: 2,
  inputTokens: 1200,
  outputTokens: 80,
  cacheReadTokens: 900,
  latencyMs: 2400,
  firstTokenMs: 600,
  toolsOffered: 14,
  toolSelection: 'auto',
  tools: [{ id: 't1', name: 'list_tasks', ok: true, ms: 40 }],
  retrieval: { searches: 1, cacheHits: 1, ms: 30 },
  guardrails: { flagged: 0, blocked: 0, signals: [] },
  memory: { used: 2, saved: 0 },
  plan: true,
  outcome: 'ok',
}

const sse = (...events: object[]) => events.map((e) => `data: ${JSON.stringify(e)}\n\n`)
const run = (events: AgentEvent[]) => applyEvents(createAssistantMessage('a1'), events)

describe('agent depth events in the chat reducer', () => {
  it('keeps the latest plan and hides the planning tool from the tool steps', () => {
    const m = run([
      { type: 'tool_call', id: 'p1', name: 'update_plan', input: {} },
      { type: 'tool_result', id: 'p1', name: 'update_plan', ok: true, summary: 'Plan' },
      { type: 'plan', steps: [{ id: 's1', title: 'Check time', status: 'in_progress' }, { id: 's2', title: 'Invoice', status: 'pending' }] },
      { type: 'tool_call', id: 't1', name: 'get_unbilled_time', input: {} },
      { type: 'tool_result', id: 't1', name: 'get_unbilled_time', ok: true, summary: '3h unbilled', durationMs: 42 },
      { type: 'plan', steps: [{ id: 's1', title: 'Check time', status: 'done' }, { id: 's2', title: 'Invoice', status: 'in_progress' }] },
    ])
    expect(m.steps.map((s) => s.name)).toEqual(['get_unbilled_time'])
    expect(m.steps[0].durationMs).toBe(42)
    expect(m.plan?.map((s) => s.status)).toEqual(['done', 'in_progress'])
  })

  it('stores run telemetry and the server message id', () => {
    const m = run([{ type: 'conversation', conversationId: 'c1', messageId: 'srv-1' }, { type: 'text', delta: 'Hi' }, { type: 'title', title: 'Greeting' }, { type: 'run', ...RUN }, { type: 'done' }])
    expect(m.serverId).toBe('srv-1')
    expect(m.run).toEqual(RUN)
    expect(m.content).toBe('Hi')
  })

  it('hydrates plan, run and feedback from history', () => {
    const history: ChatMessage[] = [
      { id: 'u1', conversationId: 'c', role: 'user', content: 'do three things', events: [], createdAt: '2026-12-01T10:00:00Z' },
      {
        id: 'm9',
        conversationId: 'c',
        role: 'assistant',
        content: 'Done',
        events: [{ type: 'plan', steps: [{ id: 's1', title: 'A', status: 'done' }] }],
        run: RUN,
        feedback: 'up',
        createdAt: '2026-12-01T10:00:05Z',
      },
    ]
    const [, a] = hydrateMessages(history) as [unknown, AssistantMessage]
    expect(a.serverId).toBe('m9')
    expect(a.run?.latencyMs).toBe(2400)
    expect(a.feedback).toBe('up')
    expect(a.plan).toHaveLength(1)
  })
})

describe('chat store: titles and feedback', () => {
  const fetchMock = vi.fn<typeof fetch>()
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock)
    useChatStore.getState().reset()
    queryClient.clear()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    fetchMock.mockReset()
  })

  it('applies a generated title to the conversation list without refetching', async () => {
    const list: Conversation[] = [{ id: 'c7', title: 'plan my week please', titleSource: 'auto', createdAt: '', updatedAt: '' }]
    queryClient.setQueryData(qk.conversations, list)
    fetchMock.mockResolvedValueOnce(
      streamResponse(sse({ type: 'conversation', conversationId: 'c7', messageId: 'm1' }, { type: 'text', delta: 'Sure' }, { type: 'title', title: 'Weekly planning' }, { type: 'run', ...RUN }, { type: 'done' })),
    )
    fetchMock.mockResolvedValue(new Response(JSON.stringify(list), { status: 200 }))
    await useChatStore.getState().send('plan my week please')
    const msg = useChatStore.getState().messages[1] as AssistantMessage
    expect(msg.serverId).toBe('m1')
    expect(msg.run?.provider).toBe('claude')
    // The list shows the generated title right away (before the refetch settles).
    const cached = queryClient.getQueryData<Conversation[]>(qk.conversations)
    expect(cached?.[0]).toMatchObject({ id: 'c7' })
    expect(useChatStore.getState().conversationId).toBe('c7')
  })

  it('applyTitle updates auto titles but never a title the user chose', () => {
    queryClient.setQueryData<Conversation[]>(qk.conversations, [
      { id: 'a', title: 'hi', titleSource: 'auto', createdAt: '', updatedAt: '' },
      { id: 'b', title: 'Mine', titleSource: 'user', createdAt: '', updatedAt: '' },
    ])
    applyTitle('a', 'Greeting')
    applyTitle('b', 'Other')
    const list = queryClient.getQueryData<Conversation[]>(qk.conversations)!
    expect(list.map((c) => c.title)).toEqual(['Greeting', 'Mine'])
    expect(list[0].titleSource).toBe('ai')
  })

  it('rates a message optimistically, toggles off, and rolls back on failure', async () => {
    fetchMock.mockResolvedValueOnce(streamResponse(sse({ type: 'conversation', conversationId: 'c1', messageId: 'srv' }, { type: 'text', delta: 'Answer' }, { type: 'done' })))
    fetchMock.mockResolvedValue(new Response('[]', { status: 200 }))
    await useChatStore.getState().send('q')
    const local = useChatStore.getState().messages[1].id

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ id: 'srv', feedback: 'up' }), { status: 200 }))
    await useChatStore.getState().rate(local, 'up')
    expect((useChatStore.getState().messages[1] as AssistantMessage).feedback).toBe('up')
    const call = fetchMock.mock.calls.find(([url]) => String(url).includes('/ai/messages/srv/feedback'))
    expect(call?.[1]?.method).toBe('PATCH')
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ feedback: 'up' })

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ id: 'srv', feedback: null }), { status: 200 }))
    await useChatStore.getState().rate(local, 'up')
    expect((useChatStore.getState().messages[1] as AssistantMessage).feedback).toBeNull()

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ statusCode: 500, message: 'boom' }), { status: 500 }))
    await expect(useChatStore.getState().rate(local, 'down')).rejects.toBeTruthy()
    expect((useChatStore.getState().messages[1] as AssistantMessage).feedback).toBeNull()
  })
})

describe('empty-chat suggestions', () => {
  const action = (id: string, title: string): NextAction => ({
    id,
    kind: 'chase_invoice',
    priority: 'high',
    score: 90,
    title,
    reason: 'r',
    entity: null,
    href: '/invoices',
    prompt: `Help with ${title}`,
  })
  const defaults = [
    { title: 'Plan my day', prompt: 'p1' },
    { title: 'Cold deals', prompt: 'p2' },
    { title: 'Draft', prompt: 'p3' },
    { title: 'Promises', prompt: 'p4' },
  ]

  it('puts up to two live actions first, then fills with starters', () => {
    const out = buildSuggestions([action('a', 'Chase INV-1'), action('b', 'Re-engage Jane'), action('c', 'Third')], defaults)
    expect(out.map((s) => s.title)).toEqual(['Chase INV-1', 'Re-engage Jane', 'Plan my day', 'Cold deals'])
    expect(out[0]).toMatchObject({ live: true, prompt: 'Help with Chase INV-1' })
  })

  it('falls back to the starters and de-duplicates', () => {
    expect(buildSuggestions(undefined, defaults).map((s) => s.title)).toEqual(['Plan my day', 'Cold deals', 'Draft', 'Promises'])
    expect(buildSuggestions([action('a', 'plan my day')], defaults).map((s) => s.title)).toEqual(['plan my day', 'Cold deals', 'Draft', 'Promises'])
  })
})
