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

const TIMESTAMP_RE = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}(?::?\d{2})?)?)?$/;

/**
 * True for the timestamp forms the API accepts: `YYYY-MM-DD`, `YYYY-MM-DDTHH:mm[:ss[.fff]]`
 * (a space may replace the `T`), optionally followed by `Z` or an offset (`+05:30`, `-0300`, `+02`).
 * Unlike class-validator's `IsISO8601`, week dates, ordinal dates and basic formats that
 * `new Date()` cannot read are refused, and the date and time must exist on a calendar.
 */
export function isTimestampString(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const m = TIMESTAMP_RE.exec(value.trim());
  if (!m || !isDateString(m[1])) return false;
  if (m[2] !== undefined && (+m[2] > 23 || +m[3] > 59 || (m[4] !== undefined && +m[4] > 59))) return false;
  if (m[6] && m[6] !== 'Z') {
    const off = m[6].replace(':', '');
    if (+off.slice(1, 3) > 14 || (off.length > 3 && +off.slice(3, 5) > 59)) return false;
  }
  return true;
}

/**
 * Normalises a timestamp sent by a client to the stored UTC form (`…Z`). A value without an offset
 * is a wall-clock time in the user's timezone `tz`, never the server's; a bare date means
 * `defaultMinutes` after local midnight on that day (never later than `dateOnlyNotAfter`, so "today"
 * can mean "now" for past events). Throws a RangeError for unreadable values.
 */
export function parseUserTimestamp(value: string, tz: string, defaultMinutes = 0, dateOnlyNotAfter?: Date): string {
  const m = TIMESTAMP_RE.exec(value.trim());
  if (!m || !isTimestampString(value)) throw new RangeError(`Invalid timestamp: ${value}`);
  const [, date, hh, mm, ss, frac, offset] = m;
  if (hh === undefined) {
    const at = zonedTimeToUtc(date, defaultMinutes, tz);
    const capped = dateOnlyNotAfter && at > dateOnlyNotAfter && localDate(dateOnlyNotAfter, tz) === date ? dateOnlyNotAfter : at;
    return capped.toISOString();
  }
  if (offset) {
    const norm = offset === 'Z' ? 'Z' : offset.length === 3 ? `${offset}:00` : offset.includes(':') ? offset : `${offset.slice(0, 3)}:${offset.slice(3)}`;
    const ms = frac ? Math.floor(Number(`0.${frac}`) * 1000) : 0;
    const t = Date.parse(`${date}T${hh}:${mm}:${ss ?? '00'}${norm}`);
    return new Date(t + ms).toISOString();
  }
  const base = zonedTimeToUtc(date, +hh * 60 + +mm, tz).getTime();
  const extra = (ss ? +ss * 1000 : 0) + (frac ? Math.floor(Number(`0.${frac}`) * 1000) : 0);
  return new Date(base + extra).toISOString();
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
  return zonedTimeToUtc(dateStr, 0, tz);
}

/**
 * UTC instant of a local wall-clock time (`minutesOfDay` after midnight) on `dateStr` in `tz`.
 * DST-safe: an ambiguous time (clocks went back) resolves to its first occurrence, and a time that
 * does not exist (clocks jumped forward, e.g. midnight on a spring-forward day in Santiago or
 * Havana, or 02:30 in New York) moves forward by the size of the gap, so the result always lies on
 * the requested local day.
 */
export function zonedTimeToUtc(dateStr: string, minutesOfDay: number, tz: string): Date {
  const [y, mo, d] = parseDate(dateStr);
  const zone = safeTimezone(tz);
  const guess = Date.UTC(y, mo - 1, d, 0, minutesOfDay);
  const before = guess - tzOffsetMs(new Date(guess - 86_400_000), zone);
  const after = guess - tzOffsetMs(new Date(guess + 86_400_000), zone);
  const wanted = new Date(guess);
  const matches = (t: number) => {
    const w = wallClock(new Date(t), zone);
    return (
      w.year === wanted.getUTCFullYear() &&
      w.month === wanted.getUTCMonth() + 1 &&
      w.day === wanted.getUTCDate() &&
      w.hour === wanted.getUTCHours() &&
      w.minute === wanted.getUTCMinutes()
    );
  };
  const exact = [before, after].filter(matches);
  if (exact.length) return new Date(Math.min(...exact));
  // In a gap: read the wall time with the offset in force before the jump, which lands after it.
  return new Date(Math.max(before, after));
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
