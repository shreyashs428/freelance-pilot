import { describe, expect, it } from 'vitest'
import type { AgentEvent, ChatMessage } from '@/types'
import { applyEvents, createAssistantMessage, hydrateMessages, type AssistantMessage } from './chat-reducer'

const run = (events: AgentEvent[]) => applyEvents(createAssistantMessage('a1'), events)

describe('chat reducer', () => {
  it('streams text into one bubble and clears the status line', () => {
    const m = run([{ type: 'status', text: 'Thinking…' }, { type: 'text', delta: 'Hel' }, { type: 'text', delta: 'lo' }])
    expect(m.content).toBe('Hello')
    expect(m.status).toBeNull()
  })

  it('treats a second start as the same bubble (provider fallback)', () => {
    const m = run([
      { type: 'start', provider: 'claude', model: 'x' },
      { type: 'text', delta: 'A' },
      { type: 'start', provider: 'groq', model: 'y' },
      { type: 'text', delta: 'B' },
    ])
    expect(m.id).toBe('a1')
    expect(m.content).toBe('AB')
    expect(m.provider).toBe('groq')
  })

  it('tracks tool steps from call to result', () => {
    const pending = run([{ type: 'tool_call', id: 't1', name: 'create_task', input: { title: 'x' } }])
    expect(pending.steps[0]).toMatchObject({ id: 't1', state: 'pending' })
    const done = applyEvents(pending, [
      { type: 'tool_result', id: 't1', name: 'create_task', ok: true, summary: 'Created' },
      { type: 'tool_result', id: 't2', name: 'search', ok: false, summary: 'boom' },
    ])
    expect(done.steps.map((s) => s.state)).toEqual(['ok', 'error'])
    expect(done.steps[0].summary).toBe('Created')
  })

  it('merges sources by ref', () => {
    const src = (ref: number, title: string) => ({ ref, title, sourceType: 'doc' as const, entityId: `d${ref}`, snippet: '', score: 1 })
    const m = run([
      { type: 'sources', items: [src(2, 'B'), src(1, 'A')] },
      { type: 'sources', items: [src(2, 'B2')] },
    ])
    expect(m.sources.map((s) => `${s.ref}:${s.title}`)).toEqual(['1:A', '2:B2'])
  })

  it('records a pending confirmation, error and done', () => {
    const m = run([{ type: 'confirm', id: 'c1', name: 'delete_task', input: { taskId: 't' }, summary: 'Delete task' }, { type: 'done' }])
    expect(m.confirm).toMatchObject({ id: 'c1', state: 'pending' })
    expect(m.streaming).toBe(false)
    const e = run([{ type: 'error', message: 'Provider down' }])
    expect(e.error).toBe('Provider down')
    expect(e.streaming).toBe(false)
  })

  it('hydrates stored history including steps, sources and expired confirms', () => {
    const history: ChatMessage[] = [
      { id: 'u1', conversationId: 'c', role: 'user', content: 'hi', events: [], createdAt: '' },
      {
        id: 'a1', conversationId: 'c', role: 'assistant', content: 'Stored answer [1]', createdAt: '',
        events: [
          { type: 'tool_call', id: 't1', name: 'get_dashboard', input: {} },
          { type: 'text', delta: 'ignored because content exists' },
          { type: 'sources', items: [{ ref: 1, title: 'Doc', sourceType: 'doc', entityId: 'd1', snippet: '', score: 1 }] },
          { type: 'confirm', id: 'x', name: 'delete_task', input: {}, summary: 'Delete' },
        ],
      },
      { id: 'u2', conversationId: 'c', role: 'user', content: 'next', events: [], createdAt: '' },
    ]
    const [, a] = hydrateMessages(history) as [unknown, AssistantMessage]
    expect(a.content).toBe('Stored answer [1]')
    expect(a.steps[0].state).toBe('ok')
    expect(a.sources).toHaveLength(1)
    expect(a.confirm?.state).toBe('expired')
    expect(a.streaming).toBe(false)
  })
})
