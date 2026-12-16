/** Small text helpers shared by services. */

export function wordCount(text: string | null | undefined): number {
  if (!text) return 0;
  const m = text.trim().match(/\S+/g);
  return m ? m.length : 0;
}

/** Plain-text preview: strips common markdown markers, collapses whitespace, cuts at `max` chars. */
export function excerpt(text: string | null | undefined, max = 240): string {
  if (!text) return '';
  const plain = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/[*_`~|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length <= max ? plain : plain.slice(0, max);
}

/** A short title from a message: first line, collapsed whitespace, cut near `max` chars on a word boundary. */
export function titleFrom(text: string, max = 60): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat || 'New conversation';
  const cut = flat.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Escapes `%`, `_` and `\` for a `LIKE … ESCAPE '\'` pattern and wraps it in `%…%`. */
export function likePattern(q: string): string {
  return `%${q.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Most tags a record keeps (the API refuses more, see `IsTags`). */
export const MAX_TAGS = 20;

/**
 * Trimmed, de-duplicated (case-insensitive) non-empty tags, at most `MAX_TAGS` (earlier ones win).
 * Combining tag lists (merge, bulk "add tags", import updates) must never leave a record with more
 * tags than its own edit form may send back.
 */
export function normalizeTags(tags: readonly string[] | null | undefined): string[] {
  if (!tags) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const t = String(raw).trim().replace(/\s+/g, ' ');
    const key = t.toLowerCase();
    if (!t || seen.has(key)) continue;
    seen.add(key);
    out.push(t);
    if (out.length === MAX_TAGS) break;
  }
  return out;
}

/** Normalises optional free text: trims, and turns empty strings into null. */
export function cleanText(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const t = value.trim();
  return t ? t : null;
}

/** Parses `true`/`false`/`1`/`0`/`yes`/`no` query values; anything else is returned unchanged. */
export function parseBoolean(value: unknown): unknown {
  if (typeof value === 'boolean') return value;
  if (typeof value !== 'string') return value;
  const v = value.trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(v)) return true;
  if (['false', '0', 'no', 'off'].includes(v)) return false;
  return value;
}

/** Round to cents, half away from zero, without float artefacts (1.5 × 99.99 → 149.99, not 149.98). */
export function round2(n: number): number {
  const cents = Number((Math.abs(n) * 100).toPrecision(15));
  return (Math.sign(n) * Math.round(cents)) / 100;
}
