import { CalendarDays, Clock, UserRound } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Badge, Card, ProgressBar } from '@/components/ui'
import { PROJECT_STATUS_META } from '@/lib/constants'
import { formatCurrency, formatDuration, formatDue } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth'
import type { Project } from '@/types'

/** What the project's billable time is worth at its rate (non-billable time earns nothing). */
export function projectEarnings(p: Pick<Project, 'billableMinutes' | 'hourlyRate'>, defaultRate: number) {
  return ((p.billableMinutes ?? 0) / 60) * (p.hourlyRate ?? defaultRate)
}

export function ProjectCard({ project: p }: { project: Project }) {
  const user = useAuthStore((s) => s.user)
  const currency = user?.currency ?? 'USD'
  const earned = projectEarnings(p, user?.hourlyRate ?? 0)
  const progress = p.taskCount ? (p.doneTaskCount / p.taskCount) * 100 : 0
  const budgetPct = p.budget ? (earned / p.budget) * 100 : 0
  const due = p.dueDate ? formatDue(p.dueDate) : null
  return (
    <Link to={`/projects/${p.id}`} className="block rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <Card interactive className="relative h-full overflow-hidden">
        <div className="h-1.5 w-full" style={{ background: `linear-gradient(90deg, ${p.color}, ${p.color}99)` }} aria-hidden="true" />
        <div className="space-y-4 p-4">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="truncate text-[15px] font-semibold tracking-tight">{p.name}</h3>
              <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-fg-subtle">
                <UserRound className="size-3" /> {p.prospectName ?? 'Internal'}
              </p>
            </div>
            <Badge className={PROJECT_STATUS_META[p.status].className}>{PROJECT_STATUS_META[p.status].label}</Badge>
          </div>
          <div>
            <div className="mb-1.5 flex justify-between text-xs">
              <span className="text-fg-muted">Progress</span>
              <span className="font-medium tabular">
                {p.doneTaskCount}/{p.taskCount} tasks
              </span>
            </div>
            <ProgressBar value={progress} color={p.color} label={`${p.name} progress`} />
          </div>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <div className="flex items-center gap-1 text-fg-subtle">
                <Clock className="size-3" /> Tracked
              </div>
              <div className="mt-0.5 font-semibold tabular">{formatDuration(p.trackedMinutes)}</div>
              <div className="tabular text-fg-subtle">{formatCurrency(earned, currency)}</div>
            </div>
            <div>
              <div className="text-fg-subtle">Budget</div>
              <div className={cn('mt-0.5 font-semibold tabular', budgetPct > 100 && 'text-rose-600 dark:text-rose-400')}>{p.budget ? formatCurrency(p.budget, currency) : '—'}</div>
              {p.budget ? <div className={cn('tabular', budgetPct > 90 ? 'text-amber-600 dark:text-amber-400' : 'text-fg-subtle')}>{Math.round(budgetPct)}% used</div> : null}
            </div>
          </div>
          {due && (
            <div className={cn('flex items-center gap-1 text-xs', due.tone === 'overdue' && p.status !== 'completed' ? 'font-medium text-rose-600 dark:text-rose-400' : 'text-fg-subtle')}>
              <CalendarDays className="size-3" /> Due {due.label.toLowerCase()}
            </div>
          )}
        </div>
      </Card>
    </Link>
  )
}
