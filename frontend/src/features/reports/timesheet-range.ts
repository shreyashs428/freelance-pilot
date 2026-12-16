import { addDays, parseISODate, startOfWeek, toISODate } from '@/lib/format'
import type { ISODate } from '@/types'

export type RangePreset = 'this_week' | 'last_week' | 'this_month' | 'last_month' | 'last_30' | 'custom'

export const RANGE_PRESETS: { value: RangePreset; label: string }[] = [
  { value: 'this_week', label: 'This week' },
  { value: 'last_week', label: 'Last week' },
  { value: 'this_month', label: 'This month' },
  { value: 'last_month', label: 'Last month' },
  { value: 'last_30', label: 'Last 30 days' },
  { value: 'custom', label: 'Custom range' },
]

/** Inclusive date range for a preset, in local calendar days. Weeks start on Monday. */
export function presetRange(preset: Exclude<RangePreset, 'custom'>, today: Date = new Date()): { from: ISODate; to: ISODate } {
  const y = today.getFullYear()
  const m = today.getMonth()
  switch (preset) {
    case 'this_week': {
      const start = startOfWeek(today)
      return { from: toISODate(start), to: toISODate(addDays(start, 6)) }
    }
    case 'last_week': {
      const start = addDays(startOfWeek(today), -7)
      return { from: toISODate(start), to: toISODate(addDays(start, 6)) }
    }
    case 'this_month':
      return { from: toISODate(new Date(y, m, 1)), to: toISODate(new Date(y, m + 1, 0)) }
    case 'last_month':
      return { from: toISODate(new Date(y, m - 1, 1)), to: toISODate(new Date(y, m, 0)) }
    case 'last_30':
      return { from: toISODate(addDays(today, -29)), to: toISODate(today) }
  }
}

/** Human label for a range, e.g. "Mar 3 – 9, 2026" or "Feb 24 – Mar 2, 2026". */
export function formatRange(from: ISODate, to: ISODate): string {
  const a = parseISODate(from)
  const b = parseISODate(to)
  const sameYear = a.getFullYear() === b.getFullYear()
  const sameMonth = sameYear && a.getMonth() === b.getMonth()
  const left = a.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) })
  const right = sameMonth ? String(b.getDate()) : b.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  return from === to ? `${left}, ${a.getFullYear()}` : `${left} – ${right}, ${b.getFullYear()}`
}

/** Hours with up to two decimals, e.g. 90 → "1.5". */
export const toHours = (minutes: number) => String(Math.round((minutes / 60) * 100) / 100)
