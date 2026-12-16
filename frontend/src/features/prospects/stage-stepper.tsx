import { Check, Trophy, X } from 'lucide-react'
import { motion } from 'motion/react'
import { STAGE_META } from '@/lib/constants'
import { cn } from '@/lib/utils'
import type { ProspectStage } from '@/types'

const FLOW: ProspectStage[] = ['lead', 'contacted', 'qualified', 'proposal', 'negotiation']

export function StageStepper({ stage, onChange, disabled }: { stage: ProspectStage; onChange: (s: ProspectStage, e: React.MouseEvent) => void; disabled?: boolean }) {
  const idx = FLOW.indexOf(stage)
  const closed = stage === 'won' || stage === 'lost'
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Pipeline stage">
      <ol className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto scrollbar-none">
        {FLOW.map((s, i) => {
          const reached = closed ? stage === 'won' : i <= idx
          const current = s === stage
          return (
            <li key={s} className="min-w-0 flex-1">
              <button
                type="button"
                disabled={disabled}
                onClick={(e) => onChange(s, e)}
                aria-current={current ? 'step' : undefined}
                className={cn(
                  'relative flex h-8 w-full min-w-20 items-center justify-center gap-1 overflow-hidden rounded-md px-2 text-[11px] font-semibold transition-colors',
                  reached ? 'text-white' : 'bg-surface-2 text-fg-subtle hover:bg-surface-3 hover:text-fg',
                )}
              >
                {reached && (
                  <motion.span
                    className={cn('absolute inset-0', stage === 'won' ? 'bg-emerald-500' : 'bg-accent-gradient')}
                    initial={{ scaleX: 0 }}
                    animate={{ scaleX: 1 }}
                    style={{ originX: 0 }}
                    transition={{ duration: 0.35, delay: i * 0.04 }}
                  />
                )}
                <span className="relative flex items-center gap-1 truncate">
                  {reached && !current && <Check className="size-3" />}
                  {STAGE_META[s].label}
                </span>
              </button>
            </li>
          )
        })}
      </ol>
      <div className="flex gap-1">
        <button
          type="button"
          disabled={disabled}
          onClick={(e) => onChange('won', e)}
          aria-pressed={stage === 'won'}
          className={cn(
            'inline-flex h-8 items-center gap-1 rounded-md px-2.5 text-xs font-semibold transition-colors',
            stage === 'won' ? 'bg-emerald-500 text-white shadow-[0_6px_20px_-6px_rgb(16_185_129/0.7)]' : 'bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300',
          )}
        >
          <Trophy className="size-3.5" /> Won
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={(e) => onChange('lost', e)}
          aria-pressed={stage === 'lost'}
          className={cn(
            'inline-flex h-8 items-center gap-1 rounded-md px-2.5 text-xs font-semibold transition-colors',
            stage === 'lost' ? 'bg-rose-500 text-white' : 'bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 dark:text-rose-300',
          )}
        >
          <X className="size-3.5" /> Lost
        </button>
      </div>
    </div>
  )
}
