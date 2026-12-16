import { ArrowDownRight, ArrowUpRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { Card } from '@/components/ui'
import { useCountUp } from '@/hooks/use-count-up'
import { cn } from '@/lib/utils'

export interface StatCardProps {
  label: string
  value: number
  format?: (v: number) => string
  icon?: ReactNode
  hint?: ReactNode
  delta?: { label: string; positive?: boolean }
  tone?: 'default' | 'danger' | 'success' | 'accent'
  className?: string
}

const toneIcon = {
  default: 'bg-surface-2 text-fg-muted',
  accent: 'bg-accent-soft text-accent',
  success: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400',
  danger: 'bg-rose-500/12 text-rose-600 dark:text-rose-400',
}

export function StatCard({ label, value, format = (v) => Math.round(v).toLocaleString(), icon, hint, delta, tone = 'default', className }: StatCardProps) {
  const animated = useCountUp(value)
  return (
    <Card interactive className={cn('relative overflow-hidden p-4', className)}>
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium text-fg-subtle">{label}</p>
        {icon && <span className={cn('flex size-7 items-center justify-center rounded-lg [&_svg]:size-3.5', toneIcon[tone])}>{icon}</span>}
      </div>
      <p className="mt-2 text-2xl font-semibold tracking-tight tabular" aria-label={`${label}: ${format(value)}`}>
        <span aria-hidden="true">{format(animated)}</span>
      </p>
      <div className="mt-1 flex min-h-4 items-center gap-1.5 text-[11px]">
        {delta && (
          <span className={cn('inline-flex items-center gap-0.5 font-medium', delta.positive === false ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400')}>
            {delta.positive === false ? <ArrowDownRight className="size-3" /> : <ArrowUpRight className="size-3" />}
            {delta.label}
          </span>
        )}
        {hint && <span className="truncate text-fg-subtle">{hint}</span>}
      </div>
    </Card>
  )
}
