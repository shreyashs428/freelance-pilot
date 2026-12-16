import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { streamResponse } from '@/test/utils'
import type { AgentEvent } from '@/types'
import { useChatStore } from './chat-store'

const sse = (...events: AgentEvent[]) => [events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')]
const bodyOf = (call: unknown[]) => JSON.parse(String((call[1] as RequestInit).body)) as Record<string, unknown>

describe('regenerate / retry (round 10)', () => {
  const fetchMock = vi.fn<typeof fetch>()
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock)
    useChatStore.getState().reset()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    fetchMock.mockReset()
  })

  it('names the answer it replaces, so the API reuses the stored message instead of storing it twice', async () => {
    fetchMock.mockResolvedValueOnce(
      streamResponse(sse({ type: 'conversation', conversationId: 'c1', messageId: 'a1' }, { type: 'error', message: 'Provider down' })),
    )
    await useChatStore.getState().send('what is my rate?')
    fetchMock.mockResolvedValueOnce(
      streamResponse(sse({ type: 'conversation', conversationId: 'c1', messageId: 'a2' }, { type: 'text', delta: '90 USD/h' }, { type: 'done' })),
    )
    await useChatStore.getState().retry()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(bodyOf(fetchMock.mock.calls[1])).toMatchObject({ conversationId: 'c1', message: 'what is my rate?', retryOf: 'a1' })
    expect(useChatStore.getState().messages.map((m) => m.role)).toEqual(['user', 'assistant'])
  })

  it('a stopped read-only answer is regenerated the same way', async () => {
    fetchMock.mockImplementationOnce((_url, init) => {
      const signal = (init as RequestInit).signal!
      const enc = new TextEncoder()
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(enc.encode(...sse({ type: 'conversation', conversationId: 'c1', messageId: 'a1' }, { type: 'text', delta: 'Let me' })))
          signal.addEventListener('abort', () => controller.error(new DOMException('Aborted', 'AbortError')))
        },
      })
      return Promise.resolve(new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }))
    })
    const sending = useChatStore.getState().send('summarise Acme')
    await vi.waitFor(() => expect(useChatStore.getState().messages.at(-1)).toMatchObject({ content: 'Let me' }))
    useChatStore.getState().stop()
    await sending
    expect(useChatStore.getState().messages.at(-1)).toMatchObject({ stopped: true })

    fetchMock.mockResolvedValueOnce(streamResponse(sse({ type: 'conversation', conversationId: 'c1', messageId: 'a2' }, { type: 'done' })))
    await useChatStore.getState().retry()
    expect(bodyOf(fetchMock.mock.calls[1])).toMatchObject({ message: 'summarise Acme', retryOf: 'a1' })
  })

  it('without a stored answer (the request failed before the server took it) it sends a plain message', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ statusCode: 503, message: 'down', error: 'AI_UNAVAILABLE' }), { status: 503 }))
    await useChatStore.getState().send('hello')
    fetchMock.mockResolvedValueOnce(streamResponse(sse({ type: 'conversation', conversationId: 'c1', messageId: 'a2' }, { type: 'done' })))
    await useChatStore.getState().retry()
    expect(bodyOf(fetchMock.mock.calls[1])).not.toHaveProperty('retryOf')
  })
})
