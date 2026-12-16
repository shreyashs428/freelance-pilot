import { AlertCircle, CalendarDays, Flag } from 'lucide-react'
import { Badge } from '@/components/ui'
import { PRIORITY_META, STATUS_META } from '@/lib/constants'
import { formatDue } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { TaskPriority, TaskStatus } from '@/types'

export function PriorityBadge({ priority, className, compact }: { priority: TaskPriority; className?: string; compact?: boolean }) {
  const meta = PRIORITY_META[priority]
  return (
    <span
      className={cn('inline-flex h-5 items-center gap-1 rounded-full px-1.5 text-[11px] font-medium ring-1 ring-inset', meta.className, className)}
      title={`${meta.label} priority`}
    >
      <Flag className="size-3" aria-hidden="true" />
      {compact ? <span className="sr-only">{meta.label} priority</span> : meta.label}
    </span>
  )
}

export function StatusBadge({ status }: { status: TaskStatus }) {
  return <Badge dot={STATUS_META[status].dot}>{STATUS_META[status].label}</Badge>
}

const toneClass = {
  overdue: 'text-rose-600 dark:text-rose-400',
  today: 'text-amber-600 dark:text-amber-400',
  soon: 'text-fg-muted',
  later: 'text-fg-subtle',
  none: 'text-fg-subtle',
}

export function DueLabel({ date, done, className }: { date: string | null; done?: boolean; className?: string }) {
  if (!date) return null
  const { label, tone } = formatDue(date)
  const Icon = tone === 'overdue' && !done ? AlertCircle : CalendarDays
  return (
    <span className={cn('inline-flex items-center gap-1 text-[11px] font-medium tabular', done ? 'text-fg-subtle' : toneClass[tone], className)}>
      <Icon className="size-3" aria-hidden="true" />
      {label}
    </span>
  )
}
