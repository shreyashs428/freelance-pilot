import { describe, expect, it } from 'vitest'
import { parseAgentEvent, parseSSEText, SSEParser } from './sse'

function collect(chunks: string[]) {
  const out: string[] = []
  const p = new SSEParser((d) => out.push(d))
  for (const c of chunks) p.feed(c)
  p.flush()
  return out
}

describe('SSEParser', () => {
  it('parses a single event', () => {
    expect(collect(['data: {"type":"done"}\n\n'])).toEqual(['{"type":"done"}'])
  })

  it('handles events split at arbitrary chunk boundaries', () => {
    const full = 'data: {"type":"text","delta":"Hello"}\n\ndata: {"type":"text","delta":" world"}\n\n'
    for (let size = 1; size < full.length; size += 3) {
      const chunks = full.match(new RegExp(`[\\s\\S]{1,${size}}`, 'g'))!
      expect(collect(chunks)).toEqual(['{"type":"text","delta":"Hello"}', '{"type":"text","delta":" world"}'])
    }
  })

  it('emits multiple events contained in one chunk', () => {
    expect(collect(['data: 1\n\ndata: 2\n\ndata: 3\n\n'])).toEqual(['1', '2', '3'])
  })

  it('ignores comment / keep-alive lines', () => {
    expect(collect([': ping\n\n', ': keep-alive\ndata: x\n\n'])).toEqual(['x'])
  })

  it('ignores non-data fields', () => {
    expect(collect(['event: message\nid: 7\nretry: 1000\ndata: y\n\n'])).toEqual(['y'])
  })

  it('joins multi-line data with newlines', () => {
    expect(collect(['data: a\ndata: b\n\n'])).toEqual(['a\nb'])
  })

  it('supports CRLF line endings, including a CR/LF split across chunks', () => {
    expect(collect(['data: a\r', '\n\r\n', 'data: b\r\n\r\n'])).toEqual(['a', 'b'])
  })

  it('dispatches a trailing event without blank line on flush', () => {
    expect(collect(['data: tail'])).toEqual(['tail'])
  })

  it('keeps the value verbatim after the single optional space', () => {
    expect(collect(['data:  two spaces\n\n', 'data:nospace\n\n'])).toEqual([' two spaces', 'nospace'])
  })
})

describe('parseAgentEvent', () => {
  it('parses known event types', () => {
    expect(parseAgentEvent('{"type":"status","text":"Thinking"}')).toEqual({ type: 'status', text: 'Thinking' })
  })
  it('rejects junk and unknown types', () => {
    expect(parseAgentEvent('not json')).toBeNull()
    expect(parseAgentEvent('{"type":"weird"}')).toBeNull()
    expect(parseAgentEvent('')).toBeNull()
  })
  it('treats [DONE] as done', () => {
    expect(parseAgentEvent('[DONE]')).toEqual({ type: 'done' })
  })
})

describe('parseSSEText', () => {
  it('returns typed events in order, keeping start-twice events', () => {
    const text = [
      ': comment',
      '',
      'data: {"type":"conversation","conversationId":"c1"}',
      '',
      'data: {"type":"start","provider":"claude","model":"a"}',
      '',
      'data: {"type":"start","provider":"groq","model":"b"}',
      '',
      'data: {"type":"done"}',
      '',
    ].join('\n')
    expect(parseSSEText(text).map((e) => e.type)).toEqual(['conversation', 'start', 'start', 'done'])
  })
})
