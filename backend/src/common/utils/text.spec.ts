import { cleanText, excerpt, likePattern, MAX_TAGS, normalizeTags, parseBoolean, round2, titleFrom, wordCount } from './text';
import { orderCase } from './sql';

describe('text utilities', () => {
  it('counts words', () => {
    expect(wordCount('')).toBe(0);
    expect(wordCount(null)).toBe(0);
    expect(wordCount('  hello   world\nagain ')).toBe(3);
  });

  it('builds plain excerpts from markdown', () => {
    expect(excerpt('# Title\n\n- **bold** item\n- [link](http://x.y)\n```js\ncode()\n```\ntail')).toBe('Title bold item link tail');
    expect(excerpt('a'.repeat(500)).length).toBe(240);
    expect(excerpt('word '.repeat(10), 9)).toBe('word word');
    expect(excerpt(undefined)).toBe('');
  });

  it('makes conversation titles', () => {
    expect(titleFrom('  What did I   promise Acme? ')).toBe('What did I promise Acme?');
    const long = titleFrom('Summarise everything that happened with the Northwind retainer negotiation over the last month please');
    expect(long.endsWith('…')).toBe(true);
    expect(long.length).toBeLessThanOrEqual(61);
    expect(titleFrom('   ')).toBe('New conversation');
  });

  it('escapes LIKE patterns', () => {
    expect(likePattern('Acme')).toBe('%acme%');
    expect(likePattern('50%_off\\')).toBe('%50\\%\\_off\\\\%');
  });

  it('normalizes tags', () => {
    expect(normalizeTags([' react ', 'React', '', 'big   data', 'api'])).toEqual(['react', 'big data', 'api']);
    expect(normalizeTags(undefined)).toEqual([]);
  });

  it('cleans optional text', () => {
    expect(cleanText('  x ')).toBe('x');
    expect(cleanText('   ')).toBeNull();
    expect(cleanText(undefined)).toBeNull();
  });

  it('parses query booleans', () => {
    expect(parseBoolean('true')).toBe(true);
    expect(parseBoolean('FALSE')).toBe(false);
    expect(parseBoolean('1')).toBe(true);
    expect(parseBoolean('0')).toBe(false);
    expect(parseBoolean(true)).toBe(true);
    expect(parseBoolean('maybe')).toBe('maybe');
    expect(parseBoolean(undefined)).toBeUndefined();
  });

  it('rounds money and builds CASE ordering', () => {
    expect(round2(1.005)).toBe(1.01); // half-up, no float artefact (1.005 * 100 = 100.49999…)
    expect(round2(1.5 * 99.99)).toBe(149.99);
    expect(round2(-2.675)).toBe(-2.68);
    expect(round2(0.1 + 0.2)).toBe(0.3);
    expect(round2(690.8333)).toBe(690.83);
    expect(orderCase('t.status', ['todo', 'done'])).toContain("WHEN 'todo' THEN 0");
  });
});

describe('normalizeTags cap (Round 13)', () => {
  it('keeps at most MAX_TAGS tags, earlier ones first, after de-duplication', () => {
    const many = Array.from({ length: 25 }, (_, i) => `tag${i}`);
    expect(MAX_TAGS).toBe(20);
    expect(normalizeTags(many)).toEqual(many.slice(0, 20));
    expect(normalizeTags(['a', 'A', ...many])).toHaveLength(20);
    expect(normalizeTags(['a', 'A', ...many])[0]).toBe('a');
  });
});
