import { motion } from 'motion/react'
import { Target } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Badge, Card, CardHeader, EmptyState, buttonClasses } from '@/components/ui'
import { formatCurrency } from '@/lib/format'
import type { IncomeGoal, IncomeGoalStatus } from '@/types'
import { goalSegments, type GoalSegment } from './income-goal'

const STATUS: Record<IncomeGoalStatus, { label: string; tone: 'success' | 'info' | 'warning' }> = {
  reached: { label: 'Goal reached', tone: 'success' },
  on_track: { label: 'On track', tone: 'info' },
  behind: { label: 'Behind pace', tone: 'warning' },
}

const SEGMENT_CLASS: Record<GoalSegment['key'], string> = {
  collected: 'bg-emerald-500',
  invoiced: 'bg-sky-500',
  pipeline: 'bg-accent/50',
}

export function IncomeGoalCard({ goal, currency }: { goal: IncomeGoal | null; currency: string }) {
  if (!goal) {
    return (
      <Card>
        <CardHeader title="Monthly income goal" icon={<Target />} />
        <EmptyState
          compact
          title="Set a target for the month"
          description="See paid, invoiced and likely income against it, and how much you need per day to get there."
          action={
            <Link to="/settings#goal" className={buttonClasses('secondary', 'sm')}>
              Set a goal
            </Link>
          }
        />
      </Card>
    )
  }
  const money = (v: number) => formatCurrency(v, currency)
  const { segments, targetAt, paceAt } = goalSegments(goal)
  const status = STATUS[goal.status]
  const monthName = new Date(`${goal.month}-01T00:00:00`).toLocaleDateString(undefined, { month: 'long' })
  return (
    <Card>
      <CardHeader
        title="Monthly income goal"
        icon={<Target />}
        description={`${money(goal.collected)} of ${money(goal.target)} in ${monthName}`}
        action={<Badge tone={status.tone}>{status.label}</Badge>}
      />
      <div className="space-y-3 px-4 pb-4 sm:px-5">
        <div
          className="relative h-3 overflow-hidden rounded-full bg-surface-3"
          role="img"
          aria-label={`${Math.round(goal.progress)}% of goal collected; ${money(goal.projected)} projected including invoices and likely deals`}
        >
          <div className="absolute inset-0 flex">
            {segments.map((s, i) => (
              <motion.span
                key={s.key}
                className={SEGMENT_CLASS[s.key]}
                initial={{ width: 0 }}
                animate={{ width: `${s.width}%` }}
                transition={{ duration: 0.7, delay: i * 0.12, ease: [0.22, 1, 0.36, 1] }}
              />
            ))}
          </div>
          {goal.status !== 'reached' && <span className="absolute inset-y-0 w-0.5 bg-fg/60" style={{ left: `${paceAt}%` }} title="Where you should be today" />}
          {targetAt < 100 && <span className="absolute inset-y-0 w-0.5 bg-fg" style={{ left: `${targetAt}%` }} title="Target" />}
        </div>
        <ul className="grid grid-cols-3 gap-2 text-xs">
          {segments.map((s) => (
            <li key={s.key} className="min-w-0">
              <span className="flex items-center gap-1.5 text-fg-subtle">
                <span className={`size-2 shrink-0 rounded-full ${SEGMENT_CLASS[s.key]}`} aria-hidden="true" />
                <span className="truncate">{s.label}</span>
              </span>
              <span className="font-medium tabular-nums">{money(s.amount)}</span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-fg-muted">
          {goal.status === 'reached'
            ? `You passed your goal by ${money(goal.collected - goal.target)}. Nice work.`
            : `${money(goal.remaining)} to go · about ${money(goal.neededPerDay)} per day over the last ${goal.daysLeft} day${goal.daysLeft === 1 ? '' : 's'}.`}
        </p>
      </div>
    </Card>
  )
}
