import type { AgentEvent } from '@/types'

/**
 * Incremental Server-Sent Events parser (WHATWG semantics, data-only).
 * Feed it decoded text chunks in any split; it emits the `data` payload of each
 * complete event (lines joined with "\n"). Comment lines (starting with `:`) and
 * non-data fields (`event:`, `id:`, `retry:`) are ignored.
 */
export class SSEParser {
  private buffer = ''
  private dataLines: string[] = []
  private readonly onData: (data: string) => void

  constructor(onData: (data: string) => void) {
    this.onData = onData
  }

  feed(chunk: string) {
    this.buffer += chunk
    let idx: number
    // Process every complete line; keep the trailing partial line in the buffer.
    while ((idx = this.findLineEnd()) !== -1) {
      const line = this.buffer.slice(0, idx)
      const nl = this.buffer[idx] === '\r' && this.buffer[idx + 1] === '\n' ? 2 : 1
      this.buffer = this.buffer.slice(idx + nl)
      this.processLine(line)
    }
  }

  /** Call when the stream ends: dispatches a trailing event without a blank line. */
  flush() {
    if (this.buffer.length > 0) {
      this.processLine(this.buffer)
      this.buffer = ''
    }
    this.dispatch()
  }

  private findLineEnd() {
    for (let i = 0; i < this.buffer.length; i++) {
      const c = this.buffer[i]
      if (c === '\n') return i
      if (c === '\r') {
        // A lone \r at the very end might be the first half of \r\n: wait for more.
        if (i === this.buffer.length - 1) return -1
        return i
      }
    }
    return -1
  }

  private processLine(line: string) {
    if (line === '') {
      this.dispatch()
      return
    }
    if (line.startsWith(':')) return // comment / keep-alive
    const colon = line.indexOf(':')
    const field = colon === -1 ? line : line.slice(0, colon)
    let value = colon === -1 ? '' : line.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'data') this.dataLines.push(value)
  }

  private dispatch() {
    if (this.dataLines.length === 0) return
    const data = this.dataLines.join('\n')
    this.dataLines = []
    this.onData(data)
  }
}

const KNOWN_TYPES = new Set([
  'conversation',
  'start',
  'status',
  'text',
  'tool_call',
  'tool_result',
  'confirm',
  'sources',
  'plan',
  'title',
  'run',
  'error',
  'done',
])

/** Parse one SSE data payload into an AgentEvent. Returns null for junk / unknown types. */
export function parseAgentEvent(data: string): AgentEvent | null {
  const trimmed = data.trim()
  if (!trimmed || trimmed === '[DONE]') return trimmed === '[DONE]' ? { type: 'done' } : null
  try {
    const obj = JSON.parse(trimmed) as { type?: unknown }
    if (!obj || typeof obj !== 'object' || typeof obj.type !== 'string' || !KNOWN_TYPES.has(obj.type)) return null
    return obj as AgentEvent
  } catch {
    return null
  }
}

/** Convenience: parse a full SSE text blob into agent events (used by tests & history replay). */
export function parseSSEText(text: string): AgentEvent[] {
  const events: AgentEvent[] = []
  const parser = new SSEParser((d) => {
    const ev = parseAgentEvent(d)
    if (ev) events.push(ev)
  })
  parser.feed(text)
  parser.flush()
  return events
}
