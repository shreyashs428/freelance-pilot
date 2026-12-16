import { ProgressRing } from '@/components/ui'
import { scoreTone, STAGE_META } from '@/lib/constants'
import { cn } from '@/lib/utils'
import type { ProspectStage } from '@/types'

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
