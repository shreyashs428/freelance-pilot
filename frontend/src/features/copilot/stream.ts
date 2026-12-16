import { api } from '@/lib/api'
import { parseAgentEvent, parseSSEText, SSEParser } from '@/lib/sse'
import type { AgentEvent, ChatRequest } from '@/types'

/**
 * POST /api/ai/chat and dispatch each agent event as it arrives.
 * Uses fetch + ReadableStream (EventSource can't POST or send a Bearer token).
 * Rejects with AbortError when `signal` aborts, or ApiError for non-2xx responses.
 */
export async function streamChat(
  body: ChatRequest,
  opts: { signal?: AbortSignal; onEvent: (ev: AgentEvent) => void },
): Promise<void> {
  const res = await api.ai.chat(body, opts.signal)
  if (!res.body) {
    for (const ev of parseSSEText(await res.text())) opts.onEvent(ev)
    return
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  const parser = new SSEParser((data) => {
    const ev = parseAgentEvent(data)
    if (ev) opts.onEvent(ev)
  })
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      parser.feed(decoder.decode(value, { stream: true }))
    }
    parser.feed(decoder.decode())
    parser.flush()
  } finally {
    try {
      reader.releaseLock()
    } catch {
      /* already released */
    }
  }
}
