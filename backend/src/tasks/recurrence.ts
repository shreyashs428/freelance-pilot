/**
 * Recurring task rules. Pure functions over calendar dates (`YYYY-MM-DD`), no timezone math:
 * callers pass the user's local "today".
 *
 * A rule repeats a task every `interval` days, weeks or months. Weekly rules may name ISO weekdays
 * (1 = Monday … 7 = Sunday); monthly rules repeat on `monthDay` (clamped to short months, so a
 * task on the 31st lands on Feb 28/29 and goes back to the 31st in March).
 */
import { addDays, isDateString, isoWeekday, startOfWeek } from '../common/utils/time';

export const RECURRENCE_FREQS = ['daily', 'weekly', 'monthly'] as const;
export type RecurrenceFreq = (typeof RECURRENCE_FREQS)[number];

export interface Recurrence {
  freq: RecurrenceFreq;
  /** Every N days/weeks/months (1-365). */
  interval: number;
  /** Weekly only: ISO weekdays (sorted, unique). Empty = the weekday of the due date. */
  weekdays: number[];
  /** Monthly only: day of month 1-31 (anchor kept across short months). */
  monthDay: number | null;
  /** Last date an occurrence may fall on (inclusive), or null for no end. */
  until: string | null;
}

export interface RecurrenceInput {
  freq: RecurrenceFreq;
  interval?: number;
  weekdays?: number[];
  monthDay?: number | null;
  until?: string | null;
}

/** Hard cap on the search loops (a weekly rule never needs more than ~interval×7 steps). */
const MAX_STEPS = 4000;

function parts(date: string): [number, number, number] {
  return [Number(date.slice(0, 4)), Number(date.slice(5, 7)), Number(date.slice(8, 10))];
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** Normalises a rule; `anchor` (the task's due date) fills in the weekday / month day. */
export function normalizeRecurrence(input: RecurrenceInput, anchor: string | null): Recurrence {
  const interval = Math.min(365, Math.max(1, Math.floor(Number(input.interval ?? 1)) || 1));
  const weekdays = input.freq === 'weekly' ? [...new Set((input.weekdays ?? []).map(Number).filter((d) => d >= 1 && d <= 7))].sort((a, b) => a - b) : [];
  let monthDay: number | null = null;
  if (input.freq === 'monthly') {
    const given = input.monthDay == null ? null : Math.floor(Number(input.monthDay));
    monthDay = given && given >= 1 && given <= 31 ? given : anchor ? parts(anchor)[2] : null;
  }
  const until = input.until && isDateString(input.until) ? input.until : null;
  return { freq: input.freq, interval, weekdays, monthDay, until };
}

/** Fills in what the rule left to its anchor (a monthly rule's day of the month) so it stays fixed. */
export function pinRecurrence(rule: Recurrence, anchor: string): Recurrence {
  return rule.freq === 'monthly' && !rule.monthDay && isDateString(anchor) ? { ...rule, monthDay: parts(anchor)[2] } : rule;
}

function addMonthsClamped(date: string, months: number, monthDay: number): string {
  const [y, m] = parts(date);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const day = Math.min(monthDay, daysInMonth(year, month));
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

/** Whole weeks between the Mondays of two dates. */
function weeksBetween(a: string, b: string): number {
  const ms = Date.parse(`${startOfWeek(b)}T00:00:00Z`) - Date.parse(`${startOfWeek(a)}T00:00:00Z`);
  return Math.round(ms / (7 * 86_400_000));
}

/** The first occurrence strictly after `from` (ignores `until`). */
export function nextAfter(rule: Recurrence, from: string): string {
  if (rule.freq === 'daily') return addDays(from, rule.interval);
  if (rule.freq === 'monthly') return addMonthsClamped(from, rule.interval, rule.monthDay ?? parts(from)[2]);
  const days = rule.weekdays.length ? rule.weekdays : [isoWeekday(from)];
  let d = from;
  for (let i = 0; i < MAX_STEPS; i++) {
    d = addDays(d, 1);
    if (days.includes(isoWeekday(d)) && weeksBetween(from, d) % rule.interval === 0) return d;
  }
  return addDays(from, 7 * rule.interval);
}

/**
 * Due date of the occurrence that follows a completed one. Starts from the completed task's due
 * date (or today when it had none) and skips occurrences that are already in the past, so finishing
 * a daily task a week late creates one task for tomorrow, not seven overdue ones.
 * Returns null when the series has ended (`until`).
 */
export function nextOccurrence(rule: Recurrence, dueDate: string | null, today: string): string | null {
  let d = nextAfter(rule, dueDate ?? today);
  for (let i = 0; d <= today && i < MAX_STEPS; i++) d = nextAfter(rule, d);
  if (rule.until && d > rule.until) return null;
  return d;
}

const WEEKDAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Short human description, e.g. "Every 2 weeks on Mon, Thu" (used in corpus text and the agent). */
export function describeRecurrence(rule: Recurrence): string {
  const unit = { daily: 'day', weekly: 'week', monthly: 'month' }[rule.freq];
  let s = rule.interval === 1 ? (rule.freq === 'daily' ? 'Daily' : rule.freq === 'weekly' ? 'Weekly' : 'Monthly') : `Every ${rule.interval} ${unit}s`;
  if (rule.freq === 'weekly' && rule.weekdays.length) s += ` on ${rule.weekdays.map((d) => WEEKDAY_NAMES[d - 1]).join(', ')}`;
  if (rule.freq === 'monthly' && rule.monthDay) s += ` on day ${rule.monthDay}`;
  if (rule.until) s += ` until ${rule.until}`;
  return s;
}
