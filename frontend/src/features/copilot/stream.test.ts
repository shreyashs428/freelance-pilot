import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api'
import { streamResponse } from '@/test/utils'
import type { AgentEvent } from '@/types'
import { streamChat } from './stream'

describe('streamChat', () => {
  const fetchMock = vi.fn<typeof fetch>()
  beforeEach(() => vi.stubGlobal('fetch', fetchMock))
  afterEach(() => {
    vi.unstubAllGlobals()
    fetchMock.mockReset()
  })

  it('POSTs the body and emits events across awkward chunk boundaries', async () => {
    fetchMock.mockResolvedValueOnce(
      streamResponse([': hi\n\nda', 'ta: {"type":"conversation","conversationId":"c1"}\n', '\ndata: {"type":"text","delta":"Hé"}\n\ndata: {"type":"do', 'ne"}\n\n']),
    )
    const events: AgentEvent[] = []
    await streamChat({ message: 'hello', context: { page: '/tasks' } }, { onEvent: (e) => events.push(e) })
    expect(events.map((e) => e.type)).toEqual(['conversation', 'text', 'done'])
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/ai/chat')
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toEqual({ message: 'hello', context: { page: '/tasks' } })
  })

  it('handles multi-byte characters split across chunks', async () => {
    const bytes = new TextEncoder().encode('data: {"type":"text","delta":"€"}\n\n')
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(bytes.slice(0, 33))
        c.enqueue(bytes.slice(33))
        c.close()
      },
    })
    fetchMock.mockResolvedValueOnce(new Response(body, { status: 200 }))
    const events: AgentEvent[] = []
    await streamChat({ message: 'x' }, { onEvent: (e) => events.push(e) })
    expect(events).toEqual([{ type: 'text', delta: '€' }])
  })

  it('rejects with ApiError when AI is disabled', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ statusCode: 503, message: 'AI is not configured', error: 'AI_DISABLED' }), { status: 503 }))
    const err = await streamChat({ message: 'x' }, { onEvent: () => {} }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect((err as ApiError).isAiDisabled).toBe(true)
  })
})
