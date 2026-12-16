/**
 * Email / proposal templates with variables (pure).
 *
 *   {{prospect.firstName}}                → value, or a visible "[prospect.firstName]" placeholder when missing
 *   {{prospect.company | "your team"}}    → value, or the fallback (quotes optional)
 *
 * A first line "Subject: …" becomes the email subject. Unknown variables are left untouched and
 * reported, so a typo is visible instead of silently disappearing.
 */

export interface TemplateVariable {
  name: string;
  description: string;
  example: string;
}

export const TEMPLATE_VARIABLES: TemplateVariable[] = [
  { name: 'prospect.name', description: 'Full name', example: 'Sarah Chen' },
  { name: 'prospect.firstName', description: 'First name', example: 'Sarah' },
  { name: 'prospect.lastName', description: 'Last name', example: 'Chen' },
  { name: 'prospect.company', description: 'Company', example: 'Acme Analytics' },
  { name: 'prospect.email', description: 'Email address', example: 'sarah@acme.io' },
  { name: 'prospect.phone', description: 'Phone', example: '+1 415 555 0142' },
  { name: 'prospect.website', description: 'Website', example: 'acme-analytics.io' },
  { name: 'prospect.stage', description: 'Pipeline stage', example: 'Proposal' },
  { name: 'prospect.value', description: 'Deal value (formatted)', example: '$18,000' },
  { name: 'prospect.expectedCloseDate', description: 'Expected close date', example: 'January 12, 2027' },
  { name: 'me.name', description: 'Your name', example: 'Alex Rivera' },
  { name: 'me.firstName', description: 'Your first name', example: 'Alex' },
  { name: 'me.email', description: 'Your email', example: 'alex@rivera.studio' },
  { name: 'me.businessName', description: 'Your business name', example: 'Rivera Digital Studio' },
  { name: 'me.hourlyRate', description: 'Your hourly rate (formatted)', example: '$95' },
  { name: 'today', description: "Today's date", example: 'December 16, 2026' },
];

const KNOWN = new Set(TEMPLATE_VARIABLES.map((v) => v.name));
const PATTERN = /\{\{\s*([a-zA-Z][\w.]*)\s*(?:\|\s*("[^"]*"|'[^']*'|[^}]*?))?\s*\}\}/g;

export interface RenderedVariable {
  name: string;
  value: string | null;
  missing: boolean;
}

export interface RenderResult {
  text: string;
  variables: RenderedVariable[];
  /** Known variables with no value and no fallback. */
  missing: string[];
  /** Placeholders that are not template variables (left as typed). */
  unknown: string[];
}

export function extractVariables(content: string): string[] {
  const out = new Set<string>();
  for (const m of content.matchAll(PATTERN)) out.add(m[1]);
  return [...out];
}

export function renderTemplate(content: string, values: Record<string, string | null | undefined>): RenderResult {
  const vars = new Map<string, RenderedVariable>();
  const unknown = new Set<string>();
  const text = content.replace(PATTERN, (whole, name: string, fallbackRaw: string | undefined) => {
    if (!KNOWN.has(name)) {
      unknown.add(name);
      return whole;
    }
    const value = values[name]?.trim() || null;
    const fallback = fallbackRaw?.trim().replace(/^(["'])(.*)\1$/, '$2');
    const prev = vars.get(name);
    const missing = !value && fallback === undefined;
    vars.set(name, { name, value, missing: (prev?.missing ?? false) || missing });
    if (value) return value;
    return fallback !== undefined ? fallback : `[${name}]`;
  });
  const variables = [...vars.values()];
  return { text, variables, missing: variables.filter((v) => v.missing).map((v) => v.name), unknown: [...unknown] };
}

/** "Subject: Hello\n\nBody" → { subject: 'Hello', body: 'Body' }. */
export function splitSubject(text: string): { subject: string | null; body: string } {
  const m = /^\s*subject\s*:\s*(.+?)\s*(?:\r?\n|$)/i.exec(text);
  if (!m) return { subject: null, body: text.trim() };
  return { subject: m[1], body: text.slice(m[0].length).trim() };
}

export function firstName(full: string | null | undefined): string | null {
  const parts = (full ?? '').trim().split(/\s+/).filter(Boolean);
  return parts[0] ?? null;
}

export function lastName(full: string | null | undefined): string | null {
  const parts = (full ?? '').trim().split(/\s+/).filter(Boolean);
  return parts.length > 1 ? parts[parts.length - 1] : null;
}
