import type { IncomeGoal } from '@/types'

export interface GoalSegment {
  key: 'collected' | 'invoiced' | 'pipeline'
  label: string
  amount: number
  /** Width as a percentage of the bar (the bar spans max(target, projected)). */
  width: number
}

/**
 * Splits the goal into stacked bar segments: paid, then invoiced-and-due, then weighted pipeline.
 * When the projection overshoots the target the bar is rescaled so everything fits and the
 * target marker moves left of the end.
 */
export function goalSegments(goal: IncomeGoal): { segments: GoalSegment[]; targetAt: number; paceAt: number } {
  const scale = Math.max(goal.target, goal.projected, 1)
  const pct = (v: number) => Math.round((Math.max(0, v) / scale) * 1000) / 10
  const segments: GoalSegment[] = [
    { key: 'collected', label: 'Paid', amount: goal.collected, width: pct(goal.collected) },
    { key: 'invoiced', label: 'Invoiced, due this month', amount: goal.invoicedDue, width: pct(goal.invoicedDue) },
    { key: 'pipeline', label: 'Likely from deals', amount: goal.pipelineWeighted, width: pct(goal.pipelineWeighted) },
  ]
  return { segments, targetAt: pct(goal.target), paceAt: pct((goal.target * goal.expectedProgress) / 100) }
}
