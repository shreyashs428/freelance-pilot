import { addDays, parseISODate, toISODate } from '@/lib/format'
import type { ISODate } from '@/types'

export interface ManualRange {
  startedAt: Date
  endedAt: Date
  minutes: number
  /** The end time is on the next day (a session past midnight). */
  overnight: boolean
}

/**
 * Start and end of a manually logged session from a local date and two `HH:mm` times.
 * An end time earlier than the start time means the session ran past midnight (22:30 → 01:15),
 * as on a paper timesheet; equal times are an empty session. Null when a field is incomplete.
 */
export function manualRange(date: ISODate, from: string, to: string): ManualRange | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(from) || !/^\d{2}:\d{2}$/.test(to)) return null
  const startedAt = new Date(`${date}T${from}`)
  const overnight = to < from
  const endDate = overnight ? toISODate(addDays(parseISODate(date), 1)) : date
  const endedAt = new Date(`${endDate}T${to}`)
  if (Number.isNaN(startedAt.getTime()) || Number.isNaN(endedAt.getTime())) return null
  return { startedAt, endedAt, minutes: Math.max(0, Math.round((endedAt.getTime() - startedAt.getTime()) / 60_000)), overnight }
}
