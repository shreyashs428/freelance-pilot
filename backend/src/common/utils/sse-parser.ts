/**
 * Incremental parser for a `text/event-stream` body. Feed it decoded text chunks in order; it
 * returns each complete event's `data:` payload parsed as JSON. Comment lines (`: ping`), unknown
 * fields and non-JSON payloads are ignored. Handles `\n`, `\r\n` and `\r` line endings and events
 * split across chunks.
 */
export class SseParser {
  private buffer = '';

  feed(chunk: string): Record<string, unknown>[] {
    this.buffer += chunk;
    const out: Record<string, unknown>[] = [];
    // Normalise line endings, keeping a trailing lone \r (it may be followed by \n in the next chunk).
    const endsWithCr = this.buffer.endsWith('\r');
    let text = (endsWithCr ? this.buffer.slice(0, -1) : this.buffer).replace(/\r\n?/g, '\n');
    let idx: number;
    while ((idx = text.indexOf('\n\n')) !== -1) {
      const block = text.slice(0, idx);
      text = text.slice(idx + 2);
      const ev = SseParser.parseBlock(block);
      if (ev) out.push(ev);
    }
    this.buffer = endsWithCr ? `${text}\r` : text;
    return out;
  }

  /** True while the text fed so far stops inside an event (no blank line after it yet). */
  get midEvent(): boolean {
    return this.buffer.replace(/\r/g, '').trim().length > 0;
  }

  /** Parses whatever is left once the stream has ended (a final event without a blank line). */
  flush(): Record<string, unknown>[] {
    const rest = this.buffer.replace(/\r\n?/g, '\n').trim();
    this.buffer = '';
    if (!rest) return [];
    const ev = SseParser.parseBlock(rest);
    return ev ? [ev] : [];
  }

  static parseBlock(block: string): Record<string, unknown> | null {
    const data: string[] = [];
    for (const line of block.split('\n')) {
      if (!line || line.startsWith(':')) continue;
      const colon = line.indexOf(':');
      const field = colon === -1 ? line : line.slice(0, colon);
      if (field !== 'data') continue;
      let value = colon === -1 ? '' : line.slice(colon + 1);
      if (value.startsWith(' ')) value = value.slice(1);
      data.push(value);
    }
    if (!data.length) return null;
    try {
      const parsed: unknown = JSON.parse(data.join('\n'));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
}

/** Formats one SSE `data:` frame. */
export function sseFrame(event: unknown): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}
