import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { streamResponse } from '@/test/utils'
import type { AssistantMessage } from './chat-reducer'
import { useChatStore } from './chat-store'

const sse = (...events: object[]) => events.map((e) => `data: ${JSON.stringify(e)}\n\n`)

describe('chat store', () => {
  const fetchMock = vi.fn<typeof fetch>()
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock)
    useChatStore.getState().reset()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    fetchMock.mockReset()
  })

  it('streams one assistant bubble and remembers the conversation id', async () => {
    fetchMock.mockResolvedValueOnce(
      streamResponse(
        sse(
          { type: 'conversation', conversationId: 'c42' },
          { type: 'start', provider: 'claude', model: 'm' },
          { type: 'text', delta: 'Hi ' },
          { type: 'start', provider: 'groq', model: 'n' },
          { type: 'text', delta: 'there' },
          { type: 'done' },
        ),
      ),
    )
    await useChatStore.getState().send('hello', { page: '/' })
    const { messages, conversationId, streaming } = useChatStore.getState()
    expect(conversationId).toBe('c42')
    expect(streaming).toBe(false)
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant'])
    expect((messages[1] as AssistantMessage).content).toBe('Hi there')
  })

  it('answers a confirmation with {conversationId, action} and streams into a new bubble', async () => {
    fetchMock.mockResolvedValueOnce(
      streamResponse(sse({ type: 'conversation', conversationId: 'c1' }, { type: 'confirm', id: 'act9', name: 'delete_task', input: { taskId: 't1' }, summary: 'Delete' })),
    )
    await useChatStore.getState().send('delete my old task')
    fetchMock.mockResolvedValueOnce(streamResponse(sse({ type: 'text', delta: 'Deleted.' }, { type: 'done' })))
    await useChatStore.getState().respond('act9', true)

    const body = JSON.parse(String(fetchMock.mock.calls[1][1]?.body)) as Record<string, unknown>
    expect(body).toMatchObject({ conversationId: 'c1', action: { id: 'act9', approved: true } })
    const msgs = useChatStore.getState().messages as AssistantMessage[]
    expect(msgs).toHaveLength(3)
    expect(msgs[1].confirm?.state).toBe('approved')
    expect(msgs[2].content).toBe('Deleted.')
  })

  it('shows an inline error and can retry', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await useChatStore.getState().send('hi')
    let last = useChatStore.getState().messages.at(-1) as AssistantMessage
    expect(last.error).toMatch(/reach the server/i)

    fetchMock.mockResolvedValueOnce(streamResponse(sse({ type: 'text', delta: 'ok' }, { type: 'done' })))
    await useChatStore.getState().retry()
    const msgs = useChatStore.getState().messages
    expect(msgs).toHaveLength(2)
    last = msgs.at(-1) as AssistantMessage
    expect(last.error).toBeNull()
    expect(last.content).toBe('ok')
  })
})
