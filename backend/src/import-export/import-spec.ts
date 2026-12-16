import { PROSPECT_SOURCES, PROSPECT_STAGES, TASK_PRIORITIES, TASK_STATUSES } from '../common/enums';
import { isDateString, localDate } from '../common/utils/time';
import type { RecurrenceInput } from '../tasks/recurrence';

/**
 * Column specs, header auto-mapping and value normalisation for CSV import (pure).
 *
 * Exports from this app use the same header labels, so an export re-imports with no manual
 * mapping. Common CRM / spreadsheet synonyms ("Organization", "Deal value", "Due") map too.
 */

export const IMPORT_ENTITIES = ['prospects', 'tasks'] as const;
export type ImportEntity = (typeof IMPORT_ENTITIES)[number];

export type FieldKind = 'text' | 'longtext' | 'email' | 'money' | 'percent' | 'minutes' | 'date' | 'enum' | 'tags' | 'ref' | 'recurrence';

export interface FieldSpec {
  key: string;
  label: string;
  kind: FieldKind;
  required?: boolean;
  /** Normalised header synonyms (see `headerKey`). */
  synonyms: string[];
  values?: readonly string[];
  /** Value synonyms for enums (normalised → canonical). */
  aliases?: Record<string, string>;
}

export const PROSPECT_FIELDS: FieldSpec[] = [
  { key: 'name', label: 'Name', kind: 'text', required: true, synonyms: ['name', 'full name', 'contact', 'contact name', 'client', 'client name', 'lead', 'lead name', 'person'] },
  { key: 'company', label: 'Company', kind: 'text', synonyms: ['company', 'company name', 'organization', 'organisation', 'org', 'account', 'business', 'account name'] },
  { key: 'email', label: 'Email', kind: 'email', synonyms: ['email', 'e mail', 'email address', 'mail', 'work email'] },
  { key: 'phone', label: 'Phone', kind: 'text', synonyms: ['phone', 'phone number', 'telephone', 'tel', 'mobile', 'cell'] },
  { key: 'website', label: 'Website', kind: 'text', synonyms: ['website', 'web', 'url', 'site', 'homepage', 'domain'] },
  {
    key: 'source',
    label: 'Source',
    kind: 'enum',
    values: PROSPECT_SOURCES,
    synonyms: ['source', 'lead source', 'channel', 'origin', 'came from'],
    aliases: { 'cold outreach': 'cold_outreach', 'cold email': 'cold_outreach', outreach: 'cold_outreach', outbound: 'cold_outreach', referral: 'referral', referred: 'referral', 'word of mouth': 'referral', web: 'website', inbound: 'website', 'contact form': 'website', 'linked in': 'linkedin' },
  },
  {
    key: 'stage',
    label: 'Stage',
    kind: 'enum',
    values: PROSPECT_STAGES,
    synonyms: ['stage', 'deal stage', 'pipeline stage', 'status', 'lead status'],
    aliases: { new: 'lead', open: 'lead', prospect: 'lead', 'in contact': 'contacted', reached: 'contacted', 'proposal sent': 'proposal', quote: 'proposal', quoted: 'proposal', negotiating: 'negotiation', 'closed won': 'won', closed: 'won', signed: 'won', client: 'won', 'closed lost': 'lost', dead: 'lost' },
  },
  { key: 'value', label: 'Value', kind: 'money', synonyms: ['value', 'deal value', 'amount', 'deal amount', 'budget', 'deal size', 'estimated value', 'revenue'] },
  { key: 'probability', label: 'Probability', kind: 'percent', synonyms: ['probability', 'win probability', 'probability %', 'likelihood', 'confidence'] },
  { key: 'expectedCloseDate', label: 'Expected close date', kind: 'date', synonyms: ['expected close date', 'close date', 'expected close', 'closing date', 'target close'] },
  { key: 'tags', label: 'Tags', kind: 'tags', synonyms: ['tags', 'labels', 'tag', 'categories'] },
  { key: 'lostReason', label: 'Lost reason', kind: 'text', synonyms: ['lost reason', 'reason lost', 'loss reason'] },
  { key: 'notes', label: 'Notes', kind: 'longtext', synonyms: ['notes', 'note', 'description', 'comments', 'details', 'about'] },
];

export const TASK_FIELDS: FieldSpec[] = [
  { key: 'title', label: 'Title', kind: 'text', required: true, synonyms: ['title', 'task', 'name', 'task name', 'summary', 'subject', 'todo', 'to do'] },
  {
    key: 'status',
    label: 'Status',
    kind: 'enum',
    values: TASK_STATUSES,
    synonyms: ['status', 'state', 'column'],
    aliases: { 'to do': 'todo', open: 'todo', new: 'todo', backlog: 'todo', 'in progress': 'in_progress', doing: 'in_progress', started: 'in_progress', wip: 'in_progress', 'in review': 'review', reviewing: 'review', complete: 'done', completed: 'done', closed: 'done', finished: 'done', yes: 'done', true: 'done' },
  },
  {
    key: 'priority',
    label: 'Priority',
    kind: 'enum',
    values: TASK_PRIORITIES,
    synonyms: ['priority', 'importance', 'prio'],
    aliases: { normal: 'medium', med: 'medium', p1: 'urgent', p2: 'high', p3: 'medium', p4: 'low', critical: 'urgent', highest: 'urgent', lowest: 'low' },
  },
  { key: 'dueDate', label: 'Due date', kind: 'date', synonyms: ['due date', 'due', 'deadline', 'due on', 'date'] },
  { key: 'estimateMinutes', label: 'Estimate (min)', kind: 'minutes', synonyms: ['estimate min', 'estimate', 'estimate minutes', 'minutes', 'effort', 'estimated minutes'] },
  { key: 'project', label: 'Project', kind: 'ref', synonyms: ['project', 'project name'] },
  { key: 'prospect', label: 'Prospect', kind: 'ref', synonyms: ['prospect', 'client', 'customer', 'account'] },
  { key: 'tags', label: 'Tags', kind: 'tags', synonyms: ['tags', 'labels', 'tag'] },
  // The export's "Repeats" (`describeRecurrence`) and "Completed at" columns, so an export re-imports as it was.
  { key: 'recurrence', label: 'Repeats', kind: 'recurrence', synonyms: ['repeats', 'repeat', 'recurrence', 'recurring', 'frequency', 'repeat rule'] },
  { key: 'completedAt', label: 'Completed at', kind: 'date', synonyms: ['completed at', 'completed on', 'completion date', 'date completed', 'done at', 'finished at', 'finished on'] },
  { key: 'description', label: 'Description', kind: 'longtext', synonyms: ['description', 'notes', 'details', 'body'] },
];

export const FIELDS: Record<ImportEntity, FieldSpec[]> = { prospects: PROSPECT_FIELDS, tasks: TASK_FIELDS };

/** "Expected-Close Date (UTC)" → "expected close date utc". */
export function headerKey(h: string): string {
  return h
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[_\-/.()[\]:#*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Field key → header (exact header label), choosing the best header for each field once. */
export function suggestMapping(entity: ImportEntity, headers: string[]): Record<string, string> {
  const mapping: Record<string, string> = {};
  const used = new Set<string>();
  const keys = headers.map(headerKey);
  // Pass 1: exact synonym matches, in field order; pass 2: header contains a synonym of 4+ chars.
  for (const pass of [1, 2]) {
    for (const f of FIELDS[entity]) {
      if (mapping[f.key]) continue;
      const idx = keys.findIndex(
        (k, i) => !used.has(headers[i]) && (pass === 1 ? f.synonyms.includes(k) || k === headerKey(f.label) : f.synonyms.some((syn) => syn.length >= 4 && k.includes(syn))),
      );
      if (idx >= 0) {
        mapping[f.key] = headers[idx];
        used.add(headers[idx]);
      }
    }
  }
  return mapping;
}

// ------------------------------------------------------------------ value parsing

/** Undo this app's (and Excel's) formula-escaping apostrophe. */
export function unescapeCell(v: string): string {
  return /^'[=+\-@]/.test(v) ? v.slice(1) : v;
}

/**
 * "$18,000.50", "18.000,50 €", "1.200.000", "1 200" → number; accounting brackets "(1,500)" are
 * negative; "5k" / "1.2M" are thousands / millions; null when unparseable.
 */
export function parseMoney(raw: string): number | null {
  const bracketed = /^\s*\(.*\)\s*$/.test(raw);
  // A k/M suffix right after the number ("$5k", "1,2 M €"), not the start of a word ("500 MXN").
  const suffix = /\d\s*([km])(?![a-z])/i.exec(raw);
  const factor = !suffix ? 1 : suffix[1].toLowerCase() === 'k' ? 1_000 : 1_000_000;
  let s = raw.replace(/[^\d,.\-]/g, '');
  if (!s || s === '-') return null;
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma === -1 && s.indexOf('.') !== lastDot) {
    // "1.200.000": several dots can only be thousands separators.
    s = /^-?\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, '') : '';
  } else if (lastComma > -1 && lastDot > -1) {
    // Whichever comes last is the decimal separator.
    s = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (lastComma > -1) {
    // "1,200" (thousands) vs "12,5" (decimal): a group of exactly three digits after the comma means thousands.
    s = /,\d{3}$/.test(s) && !/,\d{3},?\d{1,2}$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
  }
  const parsed = s ? Number(s) : NaN;
  if (!Number.isFinite(parsed)) return null;
  const n = factor === 1 ? parsed : Math.round(parsed * factor * 100) / 100;
  return bracketed ? -Math.abs(n) : n;
}

const DURATION_PART = /(\d+(?:[.,]\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m)(?![a-z])/gi;

/**
 * An estimate in minutes: a bare number is minutes ("90"); "1:30" is hours and minutes; units
 * may be given ("2h", "1.5 hours", "1h 30m", "45 min"). Null when unreadable, so a duration in
 * hours is never imported as that many minutes.
 */
export function parseMinutes(raw: string): number | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (/^[\d\s.,]+$/.test(s)) return parseMoney(s);
  const clock = /^(\d{1,4}):([0-5]\d)$/.exec(s);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  // "1h30" / "1 h 30": minutes written after the hours without their own unit.
  const hoursThenMinutes = /^(\d{1,4})\s*h\s*([0-5]?\d)$/.exec(s);
  if (hoursThenMinutes) return Number(hoursThenMinutes[1]) * 60 + Number(hoursThenMinutes[2]);
  let total = 0;
  let found = false;
  const rest = s.replace(DURATION_PART, (_m, num: string, unit: string) => {
    found = true;
    total += Number(num.replace(',', '.')) * (unit.startsWith('h') ? 60 : 1);
    return ' ';
  });
  if (!found || rest.replace(/\band\b/g, '').replace(/[\s,+]/g, '') !== '') return null;
  return total;
}

const ZONED_TIMESTAMP = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s*(?:Z|[+-]\d{2}:?\d{2})$/i;

/**
 * Accepts YYYY-MM-DD, YYYY/MM/DD, DD.MM.YYYY, M/D/YYYY (D/M/YYYY when the first part > 12) and ISO
 * timestamps. A timestamp with a zone (`…Z`, `…+02:00`) is the day it falls on in `tz` (an export
 * from another tool in UTC); one without a zone keeps the day as written.
 */
export function parseDateCell(raw: string, tz?: string): string | null {
  const s = raw.trim();
  if (tz && ZONED_TIMESTAMP.test(s)) {
    const at = new Date(s.replace(' ', 'T').replace(/\s+(?=[Z+-])/i, '').replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
    if (!Number.isNaN(at.getTime())) return localDate(at, tz);
  }
  let y: number, mo: number, d: number;
  let m: RegExpExecArray | null;
  if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ].*)?$/.exec(s))) [y, mo, d] = [+m[1], +m[2], +m[3]];
  else if ((m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(s))) [d, mo, y] = [+m[1], +m[2], +m[3]];
  else if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s))) {
    const a = +m[1];
    const b = +m[2];
    [mo, d] = a > 12 ? [b, a] : [a, b];
    y = +m[3];
  } else return null;
  const iso = `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return isDateString(iso) ? iso : null;
}

export function parseEnum(raw: string, f: FieldSpec): string | null {
  const k = headerKey(raw);
  const canonical = k.replace(/ /g, '_');
  if (f.values?.includes(canonical)) return canonical;
  return f.aliases?.[k] ?? null;
}

export function parseTags(raw: string): string[] {
  return raw
    .split(/[;,|]/)
    .map((t) => t.trim())
    .filter(Boolean);
}

const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const FREQ_OF: Record<string, RecurrenceInput['freq']> = { day: 'daily', week: 'weekly', month: 'monthly' };

/**
 * Reads a repeat rule written the way the export writes it (`describeRecurrence`): "Daily", "Weekly",
 * "Monthly", "Every 2 weeks", "… on Mon, Thu", "… on day 15", "… until 2027-06-30". Weekday names may
 * be written out ("Monday") and the separators may be "," / "&" / "and". Null when unreadable.
 */
export function parseRecurrence(raw: string): RecurrenceInput | null {
  const s = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  const m = /^(?:(daily|weekly|monthly)|every (?:(\d{1,3}) )?(day|week|month)s?)(?: on (?:day (\d{1,2})|([a-z ,&]+?)))?(?: until (\S+))?$/.exec(s);
  if (!m) return null;
  const freq = m[1] ? ({ daily: 'daily', weekly: 'weekly', monthly: 'monthly' } as const)[m[1] as 'daily'] : FREQ_OF[m[3]];
  const interval = m[2] ? Number(m[2]) : 1;
  if (interval < 1 || interval > 365) return null;
  const rule: RecurrenceInput = { freq, interval };
  if (m[4] !== undefined) {
    const day = Number(m[4]);
    if (freq !== 'monthly' || day < 1 || day > 31) return null;
    rule.monthDay = day;
  }
  if (m[5] !== undefined) {
    if (freq !== 'weekly') return null;
    const names = m[5].split(/\s*(?:,|&|\band\b)\s*/).map((w) => w.trim()).filter(Boolean);
    // "Mon", "Tues", "Thursday": three or more letters that start the day's name.
    const days = names.map((w) => WEEKDAYS.findIndex((d) => w.length >= 3 && d.startsWith(w)) + 1);
    if (!days.length || days.some((d) => d < 1)) return null;
    rule.weekdays = [...new Set(days)].sort((a, b) => a - b);
  }
  if (m[6] !== undefined) {
    if (!isDateString(m[6])) return null;
    rule.until = m[6];
  }
  return rule;
}

export interface BuiltRow {
  data: Record<string, unknown>;
  /** Values of `ref` fields (names to resolve), keyed by field. */
  refs: Record<string, string>;
  errors: string[];
  warnings: string[];
}

/** Turns one CSV row into a create payload using `mapping` (field → header). */
export function buildRow(entity: ImportEntity, headers: string[], cells: string[], mapping: Record<string, string>, tz?: string): BuiltRow {
  const out: BuiltRow = { data: {}, refs: {}, errors: [], warnings: [] };
  for (const f of FIELDS[entity]) {
    const header = mapping[f.key];
    const col = header ? headers.indexOf(header) : -1;
    const raw = col >= 0 ? unescapeCell((cells[col] ?? '').trim()) : '';
    if (!raw) {
      if (f.required) out.errors.push(`${f.label} is required`);
      continue;
    }
    switch (f.kind) {
      case 'text':
      case 'longtext':
        out.data[f.key] = raw;
        break;
      case 'email':
        out.data[f.key] = raw.toLowerCase();
        break;
      case 'money':
      case 'minutes':
      case 'percent': {
        const n = f.kind === 'minutes' ? parseMinutes(raw) : parseMoney(raw.replace('%', ''));
        if (n === null) out.warnings.push(`${f.label} “${raw}” is not a number; left empty`);
        else if (n < 0) out.warnings.push(`${f.label} “${raw}” is negative; left empty`);
        else if (f.kind === 'money') out.data[f.key] = Math.round(n * 100) / 100;
        // "0.4" without a % sign is a fraction (spreadsheets export percentages that way).
        else if (f.kind === 'percent') out.data[f.key] = Math.round(!raw.includes('%') && n > 0 && n < 1 ? n * 100 : n);
        else out.data[f.key] = Math.round(n);
        break;
      }
      case 'date': {
        const d = parseDateCell(raw, tz);
        if (!d) out.warnings.push(`${f.label} “${raw}” is not a date; left empty`);
        else out.data[f.key] = d;
        break;
      }
      case 'enum': {
        const v = parseEnum(raw, f);
        if (!v) out.warnings.push(`Unknown ${f.label.toLowerCase()} “${raw}”; using the default`);
        else out.data[f.key] = v;
        break;
      }
      case 'tags':
        out.data[f.key] = parseTags(raw).map((t) => t.toLowerCase().slice(0, 40)).slice(0, 20);
        break;
      case 'ref':
        out.refs[f.key] = raw;
        break;
      case 'recurrence': {
        const rule = parseRecurrence(raw);
        if (!rule) out.warnings.push(`${f.label} “${raw}” is not a repeat rule; imported as a one-off task`);
        else out.data[f.key] = rule;
        break;
      }
    }
  }
  const rule = out.data.recurrence as RecurrenceInput | undefined;
  const due = out.data.dueDate as string | undefined;
  if (rule?.until && due && rule.until < due) {
    // The backend refuses such a rule, which would fail the whole import.
    out.warnings.push(`Repeats ends on ${rule.until}, before the due date; imported as a one-off task`);
    delete out.data.recurrence;
  }
  if (out.data.completedAt !== undefined && out.data.status !== 'done') {
    out.warnings.push('Completed at is only kept for tasks with status done; ignored');
    delete out.data.completedAt;
  }
  return out;
}
