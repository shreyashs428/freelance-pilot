import type { CalendarItem, ISODate } from '@/types'

/** Calendar grid helpers over `YYYY-MM-DD` strings (UTC arithmetic: DST-proof). Weeks start on Monday. */

export type CalendarMode = 'month' | 'week'

const DAY = 86_400_000
const toUtc = (d: ISODate) => Date.parse(`${d.slice(0, 10)}T00:00:00Z`)
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10)

export const addDays = (d: ISODate, n: number): ISODate => fromUtc(toUtc(d) + n * DAY)
export const weekday = (d: ISODate) => ((new Date(toUtc(d)).getUTCDay() + 6) % 7) + 1
export const startOfWeek = (d: ISODate) => addDays(d, 1 - weekday(d))
export const startOfMonth = (d: ISODate) => `${d.slice(0, 7)}-01`
export const sameMonth = (a: ISODate, b: ISODate) => a.slice(0, 7) === b.slice(0, 7)

export function addMonths(d: ISODate, n: number): ISODate {
  const y = Number(d.slice(0, 4))
  const m = Number(d.slice(5, 7)) - 1 + n
  const year = y + Math.floor(m / 12)
  const month = ((m % 12) + 12) % 12
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  const day = Math.min(Number(d.slice(8, 10)), last)
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** Every day shown for `anchor`: whole weeks covering its month, or its week. */
export function visibleDays(mode: CalendarMode, anchor: ISODate): ISODate[] {
  const first = mode === 'week' ? startOfWeek(anchor) : startOfWeek(startOfMonth(anchor))
  const last = mode === 'week' ? addDays(first, 6) : addDays(startOfWeek(addDays(addMonths(startOfMonth(anchor), 1), -1)), 6)
  const days: ISODate[] = []
  for (let d = first; d <= last; d = addDays(d, 1)) days.push(d)
  return days
}

export function visibleRange(mode: CalendarMode, anchor: ISODate) {
  const days = visibleDays(mode, anchor)
  return { from: days[0], to: days[days.length - 1] }
}

export function shiftAnchor(mode: CalendarMode, anchor: ISODate, dir: -1 | 1): ISODate {
  return mode === 'week' ? addDays(anchor, 7 * dir) : addMonths(startOfMonth(anchor), dir)
}

export function groupByDate(items: CalendarItem[]): Map<ISODate, CalendarItem[]> {
  const map = new Map<ISODate, CalendarItem[]>()
  for (const item of items) {
    const list = map.get(item.date)
    if (list) list.push(item)
    else map.set(item.date, [item])
  }
  return map
}

/** Moves one item to another day in a cached calendar view (optimistic drag-and-drop). */
export function moveItem(items: CalendarItem[], id: string, date: ISODate, today: ISODate): CalendarItem[] {
  return items
    .map((i) => (i.id === id ? { ...i, date, overdue: !i.done && date < today } : i))
    .sort((a, b) => a.date.localeCompare(b.date) || Number(a.done) - Number(b.done) || (a.time ?? '').localeCompare(b.time ?? '') || a.title.localeCompare(b.title))
}

export function rangeTitle(mode: CalendarMode, anchor: ISODate, locale?: string): string {
  const fmt = (d: ISODate, o: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00Z`).toLocaleDateString(locale, { timeZone: 'UTC', ...o })
  if (mode === 'month') return fmt(anchor, { month: 'long', year: 'numeric' })
  const from = startOfWeek(anchor)
  const to = addDays(from, 6)
  if (sameMonth(from, to)) return `${fmt(from, { month: 'short', day: 'numeric' })} – ${fmt(to, { day: 'numeric' })}, ${to.slice(0, 4)}`
  return `${fmt(from, { month: 'short', day: 'numeric' })} – ${fmt(to, { month: 'short', day: 'numeric', year: 'numeric' })}`
}
