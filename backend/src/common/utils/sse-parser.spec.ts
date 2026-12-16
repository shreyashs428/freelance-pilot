import { SseParser, sseFrame } from './sse-parser';
import { StreamCollector } from '../../ai/chat.service';

describe('SseParser', () => {
  it('parses complete events and ignores comments', () => {
    const p = new SseParser();
    const out = p.feed(': ping\n\ndata: {"type":"text","delta":"Hi"}\n\ndata: {"type":"done"}\n\n');
    expect(out).toEqual([{ type: 'text', delta: 'Hi' }, { type: 'done' }]);
  });

  it('handles events split across chunks', () => {
    const p = new SseParser();
    expect(p.feed('data: {"type":"te')).toEqual([]);
    expect(p.feed('xt","delta":"a"}\n')).toEqual([]);
    expect(p.feed('\ndata: {"type":"done"}\n\n')).toEqual([{ type: 'text', delta: 'a' }, { type: 'done' }]);
  });

  it('handles CRLF and CR split between chunks', () => {
    const p = new SseParser();
    expect(p.feed('data: {"a":1}\r')).toEqual([]);
    expect(p.feed('\n\r\ndata: {"b":2}\r\n\r\n')).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it('joins multi-line data and skips non-JSON and other fields', () => {
    const p = new SseParser();
    expect(p.feed('event: x\nid: 3\ndata: {"a":\ndata: 1}\n\ndata: not json\n\ndata: [1,2]\n\n')).toEqual([{ a: 1 }]);
  });

  it('flushes a trailing event without a blank line', () => {
    const p = new SseParser();
    expect(p.feed('data: {"type":"done"}')).toEqual([]);
    expect(p.flush()).toEqual([{ type: 'done' }]);
    expect(p.flush()).toEqual([]);
  });

  it('formats frames', () => {
    expect(sseFrame({ type: 'done' })).toBe('data: {"type":"done"}\n\n');
  });
});

describe('StreamCollector', () => {
  const enc = new TextEncoder();
  it('accumulates text and keeps non-text events', () => {
    const c = new StreamCollector();
    const body =
      'data: {"type":"start","model":"x"}\n\n: ping\n\ndata: {"type":"text","delta":"Hel"}\n\ndata: {"type":"text","delta":"lo"}\n\n' +
      'data: {"type":"tool_call","id":"t1","name":"list_tasks","input":{}}\n\ndata: {"type":"confirm","id":"c1","name":"create_task","input":{"title":"X"},"summary":"Create task X"}\n\ndata: {"type":"done"}\n\n';
    const bytes = enc.encode(body);
    // feed in awkward pieces, splitting a multi-byte boundary-safe ascii body
    for (let i = 0; i < bytes.length; i += 7) c.feedBytes(bytes.slice(i, i + 7));
    c.end();
    expect(c.text).toBe('Hello');
    expect(c.sawDone).toBe(true);
    expect(c.events.map((e) => e.type)).toEqual(['start', 'tool_call', 'confirm']);
    expect(c.confirm).toEqual({ id: 'c1', name: 'create_task', input: { title: 'X' }, summary: 'Create task X' });
    expect(c.bytes).toBe(bytes.length);
  });

  it('decodes multi-byte characters split across chunks', () => {
    const c = new StreamCollector();
    const bytes = enc.encode('data: {"type":"text","delta":"café ☕"}\n\n');
    const cut = bytes.length - 6;
    c.feedBytes(bytes.slice(0, cut));
    c.feedBytes(bytes.slice(cut));
    c.end();
    expect(c.text).toBe('café ☕');
  });

  it('knows when the bytes so far stop inside a frame (round 9)', () => {
    const c = new StreamCollector();
    c.feedBytes(enc.encode('data: {"type":"start"}\n\n: ping\n\n'));
    expect(c.midFrame).toBe(false);
    c.feedBytes(enc.encode('data: {"type":"text","del'));
    expect(c.midFrame).toBe(true);
    c.feedBytes(enc.encode('ta":"x"}\r\n\r\n'));
    expect(c.midFrame).toBe(false);
    expect(c.text).toBe('x');
  });
});
