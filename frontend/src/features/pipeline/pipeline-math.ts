import { parseISODate } from '@/lib/format'
import type { ForecastMonth, FunnelStep, StageVelocity } from '@/types'

/** Percentages arrive as 0-100 numbers: 45.67 → "46%" (null → "—"). */
export const pct = (v: number | null | undefined, digits = 0) => (v === null || v === undefined ? '—' : `${v.toFixed(digits)}%`)

/** The stage where deals wait longest (needs at least one sample or open deal), or null. */
export function bottleneck(velocity: StageVelocity[]): StageVelocity | null {
  let best: StageVelocity | null = null
  let bestDays = 0
  for (const v of velocity) {
    const days = Math.max(v.avgDays ?? 0, v.openAvgDays ?? 0)
    if ((v.samples > 0 || v.openDeals > 0) && days > bestDays) {
      best = v
      bestDays = days
    }
  }
  return best
}

/** Bar widths (% of the widest step) for the funnel, never 0 for a reached step so the label fits. */
export function funnelWidths(steps: FunnelStep[]): number[] {
  const max = Math.max(1, ...steps.map((s) => s.reached))
  return steps.map((s) => (s.reached ? Math.max(8, (s.reached / max) * 100) : 0))
}

/** The step with the biggest relative drop-off from the previous one. */
export function biggestDrop(steps: FunnelStep[]): FunnelStep | null {
  let worst: FunnelStep | null = null
  for (const s of steps) if (s.conversion !== null && (worst === null || s.conversion < (worst.conversion ?? 100))) worst = s
  return worst
}

export interface ForecastRow {
  month: string
  label: string
  won: number
  weighted: number
  /** Best case minus the weighted amount, stacked on top of it. */
  upside: number
  deals: number
  overdueDeals: number
}

export function forecastRows(months: ForecastMonth[]): ForecastRow[] {
  return months.map((m) => ({
    month: m.month,
    label: parseISODate(`${m.month}-01`).toLocaleDateString(undefined, { month: 'short' }),
    won: m.won,
    weighted: Math.round(m.weighted),
    upside: Math.max(0, Math.round(m.bestCase - m.weighted)),
    deals: m.deals,
    overdueDeals: m.overdueDeals,
  }))
}
