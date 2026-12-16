/** Text helpers for copilot memories (no framework imports: also used by the demo seed). */

export function normalizeMemory(text: string): string {
  return text
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?;,:]+$/g, '')
    .trim()
    .slice(0, 500);
}

const SECRET_PATTERNS: [RegExp, string][] = [
  [/\b(?:password|passwd|passcode|pin code|api[ _-]?key|secret key|access token|private key)\b\s*(?:is|=|:)/i, 'a password or key'],
  [/\b(?:sk|pk|rk)[-_](?:live|test|proj|ant)?[-_]?[A-Za-z0-9]{16,}\b/, 'an API key'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'an access key'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'a private key'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/, 'a token'],
];

/** Luhn-valid 13-19 digit runs (spaces/dashes allowed) look like card numbers. */
function hasCardNumber(text: string): boolean {
  for (const m of text.matchAll(/\b(?:\d[ -]?){13,19}\b/g)) {
    const digits = m[0].replace(/\D/g, '');
    if (digits.length < 13 || digits.length > 19) continue;
    let sum = 0;
    for (let i = 0; i < digits.length; i++) {
      let d = Number(digits[digits.length - 1 - i]);
      if (i % 2 === 1) {
        d *= 2;
        if (d > 9) d -= 9;
      }
      sum += d;
    }
    if (sum % 10 === 0) return true;
  }
  return false;
}

/** Returns what kind of secret the text seems to contain, or null. Memories must never hold credentials. */
export function secretKind(text: string): string | null {
  for (const [re, kind] of SECRET_PATTERNS) if (re.test(text)) return kind;
  return hasCardNumber(text) ? 'a card number' : null;
}
