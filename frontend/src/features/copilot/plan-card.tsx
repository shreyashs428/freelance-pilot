import { Check, Circle, ListChecks, Minus } from 'lucide-react'
import { motion } from 'motion/react'
import { ProgressBar, Spinner } from '@/components/ui'
import { cn } from '@/lib/utils'
import type { PlanStep } from '@/types'

function StepMarker({ step, live }: { step: PlanStep; live: boolean }) {
  if (step.status === 'done')
    return (
      <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} className="flex size-4 items-center justify-center rounded-full bg-emerald-500 text-white">
        <Check className="size-2.5" strokeWidth={3} />
      </motion.span>
    )
  if (step.status === 'skipped')
    return (
      <span className="flex size-4 items-center justify-center rounded-full bg-zinc-400/40 text-fg-muted">
        <Minus className="size-2.5" strokeWidth={3} />
      </span>
    )
  if (step.status === 'in_progress') return live ? <Spinner className="size-4 text-accent" label="In progress" /> : <Circle className="size-4 text-accent" />
  return <Circle className="size-4 text-fg-subtle" />
}

const STATUS_LABEL: Record<PlanStep['status'], string> = { pending: 'to do', in_progress: 'in progress', done: 'done', skipped: 'skipped' }

/** The agent's step-by-step plan for a multi-step request, updated live as it works. */
export function PlanCard({ steps, streaming }: { steps: PlanStep[]; streaming: boolean }) {
  if (!steps.length) return null
  const finished = steps.filter((s) => s.status === 'done' || s.status === 'skipped').length
  const pct = Math.round((finished / steps.length) * 100)
  return (
    <section aria-label="Plan" className="rounded-xl border border-accent/25 bg-accent-soft/40 px-3 py-2.5">
      <header className="flex items-center gap-2 text-xs font-semibold text-fg">
        <ListChecks className="size-3.5 text-accent" aria-hidden="true" />
        <span className="flex-1">Plan</span>
        <span className="tabular font-medium text-fg-muted">
          {finished}/{steps.length}
        </span>
      </header>
      <ProgressBar value={pct} className="mt-2 h-1" label={`Plan progress ${pct}%`} />
      <ol className="mt-2 space-y-1.5">
        {steps.map((s) => (
          <li key={s.id} className="flex items-start gap-2 text-[13px]">
            <span className="mt-0.5 shrink-0">
              <StepMarker step={s} live={streaming} />
            </span>
            <span className={cn('min-w-0 flex-1 leading-snug', s.status === 'done' && 'text-fg-muted', s.status === 'skipped' && 'text-fg-subtle line-through')}>
              {s.title}
              <span className="sr-only"> ({STATUS_LABEL[s.status]})</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  )
}
