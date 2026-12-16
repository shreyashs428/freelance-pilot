import { Brain, BookOpen, Check, ChevronDown, Eye, ListChecks, PenLine, Search, ShieldAlert, Sparkles, Timer, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useState } from 'react'
import { Spinner } from '@/components/ui'
import { formatMs } from '@/lib/format'
import { toolIcon, toolLabel } from '@/lib/tools'
import { cn } from '@/lib/utils'
import type { ToolStep } from './chat-reducer'

const ICONS = { read: Eye, write: PenLine, danger: ShieldAlert, ai: Sparkles, search: Search, timer: Timer, memory: Brain, plan: ListChecks }

function StepIcon({ step }: { step: ToolStep }) {
  if (step.state === 'pending') return <Spinner className="size-3.5 text-accent" label="Running" />
  if (step.state === 'error')
    return (
      <span className="flex size-4 items-center justify-center rounded-full bg-rose-500 text-white">
        <X className="size-2.5" strokeWidth={3} />
      </span>
    )
  return (
    <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 600, damping: 20 }} className="flex size-4 items-center justify-center rounded-full bg-emerald-500 text-white">
      <Check className="size-2.5" strokeWidth={3} />
    </motion.span>
  )
}

function inputPreview(input: Record<string, unknown>) {
  const entries = Object.entries(input ?? {}).filter(([, v]) => v !== null && v !== undefined && v !== '')
  if (!entries.length) return null
  return entries
    .slice(0, 4)
    .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
    .join(' · ')
}

/** Collapsible list of agent tool calls with live status. */
export function ToolSteps({ steps, streaming }: { steps: ToolStep[]; streaming: boolean }) {
  const pending = steps.some((s) => s.state === 'pending')
  const [open, setOpen] = useState<boolean | null>(null)
  const expanded = open ?? (streaming || pending)
  if (!steps.length) return null
  const done = steps.filter((s) => s.state !== 'pending').length

  return (
    <div className="rounded-xl border border-border bg-surface-2/50">
      <button type="button" onClick={() => setOpen(!expanded)} aria-expanded={expanded} className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-fg-muted hover:text-fg">
        {pending ? <Spinner className="size-3.5 text-accent" /> : <BookOpen className="size-3.5" />}
        <span className="flex-1">
          {pending ? 'Working' : 'Used'} {steps.length} {steps.length === 1 ? 'tool' : 'tools'}
          {pending && <span className="tabular text-fg-subtle"> · {done}/{steps.length}</span>}
        </span>
        <ChevronDown className={cn('size-3.5 transition-transform', expanded && 'rotate-180')} />
      </button>
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.ol initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden border-t border-border px-3 py-2">
            <AnimatePresence initial={false}>
              {steps.map((s) => {
                const Icon = ICONS[toolIcon(s.name)]
                const preview = inputPreview(s.input)
                return (
                  <motion.li key={s.id} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} className="flex gap-2.5 py-1.5">
                    <span className="mt-0.5">
                      <StepIcon step={s} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className={cn('flex items-center gap-1.5 text-xs font-medium', s.state === 'error' ? 'text-rose-600 dark:text-rose-400' : 'text-fg')}>
                        <Icon className="size-3 text-fg-subtle" aria-hidden="true" />
                        {toolLabel(s.name, s.state)}
                      </p>
                      {s.summary && (
                        <p className="mt-0.5 text-[11px] leading-relaxed text-fg-muted">
                          {s.summary}
                          {typeof s.durationMs === 'number' && <span className="tabular text-fg-subtle"> · {formatMs(s.durationMs)}</span>}
                        </p>
                      )}
                      {!s.summary && preview && <p className="mt-0.5 truncate font-mono text-[10px] text-fg-subtle">{preview}</p>}
                    </div>
                  </motion.li>
                )
              })}
            </AnimatePresence>
          </motion.ol>
        )}
      </AnimatePresence>
    </div>
  )
}
