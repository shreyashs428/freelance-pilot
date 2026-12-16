import { CalendarCheck2, Hourglass, Snowflake, TimerOff } from 'lucide-react'
import { ProgressRing } from '@/components/ui'
import { scoreTone, STAGE_META } from '@/lib/constants'
import { formatDue, formatShortDate } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { ProspectStage, StaleInfo } from '@/types'

const STALE_ICON = { close_date_passed: TimerOff, no_contact: Snowflake, stuck_in_stage: Hourglass } as const

/** "Going cold" marker: why an open deal needs attention (from the backend's stale detection). */
export function StaleBadge({ stale, compact, className }: { stale: StaleInfo | null; compact?: boolean; className?: string }) {
  if (!stale) return null
  const Icon = STALE_ICON[stale.reason]
  const tone = stale.reason === 'close_date_passed' ? 'bg-rose-500/12 text-rose-700 ring-rose-500/25 dark:text-rose-300' : 'bg-sky-500/12 text-sky-700 ring-sky-500/25 dark:text-sky-300'
  return (
    <span
      data-stale={stale.reason}
      title={stale.label}
      className={cn('inline-flex h-5 max-w-full items-center gap-1 whitespace-nowrap rounded-full px-1.5 text-[11px] font-medium ring-1 ring-inset', tone, className)}
    >
      <Icon className="size-3 shrink-0" aria-hidden="true" />
      {compact ? <span className="sr-only">{stale.label}</span> : <span className="truncate">{stale.label}</span>}
    </span>
  )
}

/** Expected close date, red once it has passed. */
export function CloseDate({ date, className }: { date: string | null; className?: string }) {
  if (!date) return null
  // Local calendar day, same rule as task due dates.
  const past = formatDue(date).tone === 'overdue'
  return (
    <span className={cn('inline-flex items-center gap-1 text-[11px] tabular', past ? 'font-medium text-rose-600 dark:text-rose-400' : 'text-fg-subtle', className)} title={`Expected close ${date}`}>
      <CalendarCheck2 className="size-3" aria-hidden="true" />
      Close {formatShortDate(date)}
    </span>
  )
}

export function StagePill({ stage, className }: { stage: ProspectStage; className?: string }) {
  const m = STAGE_META[stage]
  return (
    <span className={cn('inline-flex h-5 items-center gap-1.5 whitespace-nowrap rounded-full px-2 text-[11px] font-medium ring-1 ring-inset', m.className, className)}>
      <span className={cn('size-1.5 rounded-full', m.dot)} aria-hidden="true" />
      {m.label}
    </span>
  )
}

export function ScoreBadge({ score, className }: { score: number; className?: string }) {
  const t = scoreTone(score)
  return (
    <span
      className={cn('inline-flex h-5 min-w-8 items-center justify-center rounded-md px-1.5 text-[11px] font-semibold tabular ring-1 ring-inset', t.bg, t.text, t.ring, className)}
      title={`Lead score ${Math.round(score)} / 100`}
    >
      {Math.round(score)}
    </span>
  )
}

export function ScoreRing({ score, size = 56 }: { score: number; size?: number }) {
  const t = scoreTone(score)
  return (
    <ProgressRing value={score} size={size} stroke={5} color={t.stroke} label={`Lead score ${Math.round(score)} out of 100`}>
      <span className={cn('text-sm font-semibold tabular', t.text)}>{Math.round(score)}</span>
    </ProgressRing>
  )
}
