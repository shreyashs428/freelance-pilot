import type { ISODate, RecurrenceInput, TaskRecurrence } from '@/types'

/**
 * Client-side mirror of backend/src/tasks/recurrence.ts: pure functions over `YYYY-MM-DD`
 * strings (UTC arithmetic, so no DST surprises). Used for the picker preview and the mock API.
 */

const DAY = 86_400_000
const MAX_STEPS = 4000
export const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

const toUtc = (d: string) => Date.parse(`${d.slice(0, 10)}T00:00:00Z`)
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const parts = (d: string): [number, number, number] => [Number(d.slice(0, 4)), Number(d.slice(5, 7)), Number(d.slice(8, 10))]
const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)

export const addDaysISO = (d: ISODate, n: number): ISODate => fromUtc(toUtc(d) + n * DAY)
/** ISO weekday, 1 = Monday … 7 = Sunday. */
export const isoWeekday = (d: ISODate) => ((new Date(toUtc(d)).getUTCDay() + 6) % 7) + 1
const mondayOf = (d: ISODate) => addDaysISO(d, 1 - isoWeekday(d))
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()

export function normalizeRecurrence(input: RecurrenceInput, anchor: ISODate | null): TaskRecurrence {
  const interval = Math.min(365, Math.max(1, Math.floor(Number(input.interval ?? 1)) || 1))
  const weekdays = input.freq === 'weekly' ? [...new Set((input.weekdays ?? []).map(Number).filter((d) => d >= 1 && d <= 7))].sort((a, b) => a - b) : []
  let monthDay: number | null = null
  if (input.freq === 'monthly') {
    const given = input.monthDay == null ? null : Math.floor(Number(input.monthDay))
    monthDay = given && given >= 1 && given <= 31 ? given : anchor ? parts(anchor)[2] : null
  }
  return { freq: input.freq, interval, weekdays, monthDay, until: isDate(input.until) ? input.until : null }
}

/** Fills in what the rule left to its anchor (a monthly rule's day of the month) so a series keeps it. */
export function pinRecurrence(rule: TaskRecurrence, anchor: ISODate): TaskRecurrence {
  return rule.freq === 'monthly' && !rule.monthDay && isDate(anchor) ? { ...rule, monthDay: parts(anchor)[2] } : rule
}

function addMonthsClamped(date: ISODate, months: number, monthDay: number): ISODate {
  const [y, m] = parts(date)
  const index = y * 12 + (m - 1) + months
  const year = Math.floor(index / 12)
  const month = (index % 12) + 1
  const day = Math.min(monthDay, daysInMonth(year, month))
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** First occurrence strictly after `from` (ignores `until`). */
export function nextAfter(rule: TaskRecurrence, from: ISODate): ISODate {
  if (rule.freq === 'daily') return addDaysISO(from, rule.interval)
  if (rule.freq === 'monthly') return addMonthsClamped(from, rule.interval, rule.monthDay ?? parts(from)[2])
  const days = rule.weekdays.length ? rule.weekdays : [isoWeekday(from)]
  const base = toUtc(mondayOf(from))
  let d = from
  for (let i = 0; i < MAX_STEPS; i++) {
    d = addDaysISO(d, 1)
    const weeks = Math.round((toUtc(mondayOf(d)) - base) / (7 * DAY))
    if (days.includes(isoWeekday(d)) && weeks % rule.interval === 0) return d
  }
  return addDaysISO(from, 7 * rule.interval)
}

/** Next due date after completing an occurrence; skips dates already in the past. Null when the series ended. */
export function nextOccurrence(rule: TaskRecurrence, dueDate: ISODate | null, today: ISODate): ISODate | null {
  let d = nextAfter(rule, dueDate ?? today)
  for (let i = 0; d <= today && i < MAX_STEPS; i++) d = nextAfter(rule, d)
  return rule.until && d > rule.until ? null : d
}

/** The next `count` dates of a series starting at `start` (inclusive), for the picker preview. */
export function upcomingDates(rule: TaskRecurrence, start: ISODate, count = 3): ISODate[] {
  const out: ISODate[] = [start]
  while (out.length < count) {
    const d = nextAfter(rule, out[out.length - 1])
    if (rule.until && d > rule.until) break
    out.push(d)
  }
  return rule.until && start > rule.until ? [] : out
}

export function describeRecurrence(rule: TaskRecurrence): string {
  const unit = { daily: 'day', weekly: 'week', monthly: 'month' }[rule.freq]
  let s = rule.interval === 1 ? { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly' }[rule.freq] : `Every ${rule.interval} ${unit}s`
  if (rule.freq === 'weekly' && rule.weekdays.length) s += ` on ${rule.weekdays.map((d) => WEEKDAY_SHORT[d - 1]).join(', ')}`
  if (rule.freq === 'monthly' && rule.monthDay) s += ` on day ${rule.monthDay}`
  if (rule.until) s += ` until ${rule.until}`
  return s
}

/** Presets shown in the picker. `weekdays` = Mon–Fri. */
export type RecurrencePreset = 'none' | 'daily' | 'weekdays' | 'weekly' | 'biweekly' | 'monthly' | 'custom'

export function presetOf(rule: RecurrenceInput | TaskRecurrence | null | undefined): RecurrencePreset {
  if (!rule) return 'none'
  const interval = rule.interval ?? 1
  const days = rule.weekdays ?? []
  if (rule.until) return 'custom'
  if (rule.freq === 'daily' && interval === 1) return 'daily'
  if (rule.freq === 'weekly' && interval === 1 && days.join(',') === '1,2,3,4,5') return 'weekdays'
  if (rule.freq === 'weekly' && interval === 1 && days.length <= 1) return 'weekly'
  if (rule.freq === 'weekly' && interval === 2 && days.length <= 1) return 'biweekly'
  if (rule.freq === 'monthly' && interval === 1) return 'monthly'
  return 'custom'
}

export function ruleForPreset(preset: RecurrencePreset, anchor: ISODate | null): RecurrenceInput | null {
  const wd = anchor ? [isoWeekday(anchor)] : []
  switch (preset) {
    case 'none':
      return null
    case 'daily':
      return { freq: 'daily', interval: 1 }
    case 'weekdays':
      return { freq: 'weekly', interval: 1, weekdays: [1, 2, 3, 4, 5] }
    case 'weekly':
      return { freq: 'weekly', interval: 1, weekdays: wd }
    case 'biweekly':
      return { freq: 'weekly', interval: 2, weekdays: wd }
    case 'monthly':
      return { freq: 'monthly', interval: 1, monthDay: anchor ? parts(anchor)[2] : null }
    case 'custom':
      return { freq: 'weekly', interval: 1, weekdays: wd }
  }
}
