/**
 * Date/time helpers. Timestamps are ISO-8601 UTC strings; calendar dates are `YYYY-MM-DD`.
 * "Local" means the wall clock of the user's IANA timezone, computed with Intl (no dependencies).
 */

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const formatterCache = new Map<string, Intl.DateTimeFormat>();

export function nowIso(): string {
  return new Date().toISOString();
}

export function toIso(value: Date | string | number): string {
  return new Date(value).toISOString();
}

/** True when `tz` is an IANA zone known to this runtime. */
export function isValidTimezone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Falls back to UTC for unknown zones so a bad profile value never breaks a dashboard. */
export function safeTimezone(tz: string | null | undefined): string {
  return isValidTimezone(tz) ? tz : 'UTC';
}

function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatterCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatterCache.set(tz, f);
  }
  return f;
}

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function wallClock(date: Date, tz: string): WallClock {
  const parts: Record<string, number> = {};
  for (const p of formatter(safeTimezone(tz)).formatToParts(date)) {
    if (p.type !== 'literal') parts[p.type] = Number(p.value);
  }
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: parts.hour === 24 ? 0 : parts.hour,
    minute: parts.minute,
    second: parts.second,
  };
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** The user's local calendar date (`YYYY-MM-DD`) of an instant. */
export function localDate(value: Date | string | number, tz: string): string {
  const w = wallClock(new Date(value), tz);
  return `${pad(w.year, 4)}-${pad(w.month)}-${pad(w.day)}`;
}

/** Offset of `tz` from UTC at `date`, in milliseconds (local = utc + offset). */
export function tzOffsetMs(date: Date, tz: string): number {
  const w = wallClock(date, tz);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

export function isDateString(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const m = DATE_RE.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

function parseDate(dateStr: string): [number, number, number] {
  const m = DATE_RE.exec(dateStr);
  if (!m) throw new Error(`Invalid date: ${dateStr}`);
  return [+m[1], +m[2], +m[3]];
}

/** UTC instant of local midnight at the start of `dateStr` in `tz` (DST-safe). */
export function startOfLocalDay(dateStr: string, tz: string): Date {
  const [y, mo, d] = parseDate(dateStr);
  const guess = Date.UTC(y, mo - 1, d);
  let result = guess - tzOffsetMs(new Date(guess), tz);
  const corrected = guess - tzOffsetMs(new Date(result), tz);
  if (corrected !== result) result = corrected;
  return new Date(result);
}

/** UTC instant of a local wall-clock time (`minutesOfDay` after midnight) on `dateStr` in `tz` (DST-safe). */
export function zonedTimeToUtc(dateStr: string, minutesOfDay: number, tz: string): Date {
  const [y, mo, d] = parseDate(dateStr);
  const guess = Date.UTC(y, mo - 1, d, 0, minutesOfDay);
  let result = guess - tzOffsetMs(new Date(guess), tz);
  const corrected = guess - tzOffsetMs(new Date(result), tz);
  if (corrected !== result) result = corrected;
  return new Date(result);
}

/** Local wall-clock minutes after midnight of an instant in `tz`. */
export function localMinutesOfDay(value: Date | string | number, tz: string): number {
  const w = wallClock(new Date(value), tz);
  return w.hour * 60 + w.minute;
}

export function addDays(dateStr: string, days: number): string {
  const [y, mo, d] = parseDate(dateStr);
  const dt = new Date(Date.UTC(y, mo - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

/** ISO weekday 1 (Monday) … 7 (Sunday) of a calendar date. */
export function isoWeekday(dateStr: string): number {
  const [y, mo, d] = parseDate(dateStr);
  const wd = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
  return wd === 0 ? 7 : wd;
}

/** Monday of the week that contains `dateStr`. */
export function startOfWeek(dateStr: string): string {
  return addDays(dateStr, 1 - isoWeekday(dateStr));
}

/** `YYYY-MM` of a calendar date. */
export function monthKey(dateStr: string): string {
  return dateStr.slice(0, 7);
}

/** `YYYY-MM` shifted by `delta` months. */
export function addMonths(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${pad(dt.getUTCFullYear(), 4)}-${pad(dt.getUTCMonth() + 1)}`;
}

/** Inclusive list of `count` consecutive calendar dates ending at `end`. */
export function lastNDays(end: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => addDays(end, i - count + 1));
}

/** Inclusive list of `count` months ending at `endMonth`. */
export function lastNMonths(endMonth: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => addMonths(endMonth, i - count + 1));
}

/** Everything the dashboard/filters need to reason about "today" for one user. */
export interface LocalClock {
  tz: string;
  now: Date;
  nowIso: string;
  today: string;
  startOfToday: Date;
  startOfTomorrow: Date;
  weekStart: string;
  startOfWeek: Date;
  month: string;
}

export function localClock(tz: string | null | undefined, now: Date = new Date()): LocalClock {
  const zone = safeTimezone(tz);
  const today = localDate(now, zone);
  const weekStart = startOfWeek(today);
  return {
    tz: zone,
    now,
    nowIso: now.toISOString(),
    today,
    startOfToday: startOfLocalDay(today, zone),
    startOfTomorrow: startOfLocalDay(addDays(today, 1), zone),
    weekStart,
    startOfWeek: startOfLocalDay(weekStart, zone),
    month: monthKey(today),
  };
}

/** Whole minutes between two instants: rounded, entries of 30 s or more count as at least 1 minute. */
export function minutesBetween(start: string | Date, end: string | Date): number {
  const ms = new Date(end).getTime() - new Date(start).getTime();
  if (!Number.isFinite(ms) || ms < 30_000) return 0;
  return Math.max(1, Math.round(ms / 60_000));
}
