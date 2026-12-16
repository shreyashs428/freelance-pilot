import type { Project, TimeEntry } from '@/types'

export interface Earnings {
  amount: number
  /** The single rate every billable entry was valued at, or null when project rates differ. */
  rate: number | null
}

/**
 * What billable time is worth: each entry at its project's hourly rate, or the default rate when
 * the project has none (the same rule the dashboard, timesheet and invoices use).
 */
export function billableEarnings(entries: Pick<TimeEntry, 'minutes' | 'billable' | 'projectId'>[], projects: Pick<Project, 'id' | 'hourlyRate'>[], defaultRate: number): Earnings {
  const rates = new Map(projects.map((p) => [p.id, p.hourlyRate]))
  let amount = 0
  const used = new Set<number>()
  for (const e of entries) {
    if (!e.billable || !(e.minutes > 0)) continue
    const rate = (e.projectId ? rates.get(e.projectId) : null) ?? defaultRate
    used.add(rate)
    amount += (e.minutes / 60) * rate
  }
  return { amount, rate: used.size > 1 ? null : (used.values().next().value ?? defaultRate) }
}
