import { AnimatePresence, motion } from 'motion/react'
import { ArrowRight, Check, ListChecks, X } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { Button, Card, CardHeader, ProgressRing } from '@/components/ui'
import { cn } from '@/lib/utils'
import { useUiStore, type CreateKind } from '@/stores/ui'
import type { OnboardingStep, OnboardingStepId } from '@/types'
import { nextStep, useOnboarding, useSetOnboardingDismissed } from './onboarding-hooks'

/** Steps that can be done in place open the matching create dialog instead of navigating. */
const CREATE_FOR: Partial<Record<OnboardingStepId, CreateKind>> = { prospect: 'prospect', project: 'project', task: 'task', invoice: 'invoice', knowledge: 'doc' }

export function GettingStartedCard() {
  const { data } = useOnboarding()
  const dismiss = useSetOnboardingDismissed()
  const navigate = useNavigate()
  const openCreate = useUiStore((s) => s.openCreate)
  const show = Boolean(data && !data.dismissed && !data.allDone)
  const next = data ? nextStep(data) : null

  const act = (step: OnboardingStep) => {
    const kind = CREATE_FOR[step.id]
    if (kind) openCreate(kind)
    else navigate(step.href)
  }

  return (
    <AnimatePresence initial={false}>
      {show && data && (
        <motion.section
          key="getting-started"
          aria-label="Getting started"
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: 0 }}
          transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
          className="overflow-hidden"
        >
          <Card>
            <CardHeader
              title="Getting started"
              icon={<ListChecks />}
              description={`${data.completed} of ${data.total} done. Each step unlocks more of FreelancePilot.`}
              action={
                <Button size="icon-xs" variant="ghost" aria-label="Hide getting-started checklist" loading={dismiss.isPending} onClick={() => dismiss.mutate(true)}>
                  <X />
                </Button>
              }
            />
            <div className="flex flex-col gap-4 px-4 pb-4 sm:flex-row sm:px-5">
              <ProgressRing value={data.progress} size={64} stroke={5} label={`${data.progress}% of setup done`} className="self-center sm:self-start">
                <span className="text-sm font-semibold tabular-nums">{data.progress}%</span>
              </ProgressRing>
              <ol className="grid flex-1 gap-1 sm:grid-cols-2">
                {data.steps.map((step) => {
                  const isNext = step.id === next?.id
                  return (
                    <li key={step.id}>
                      <button
                        type="button"
                        onClick={() => act(step)}
                        disabled={step.done}
                        className={cn(
                          'group flex w-full items-start gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors',
                          step.done ? 'cursor-default opacity-60' : 'hover:bg-surface-2',
                          isNext && 'bg-accent-soft hover:bg-accent/20',
                        )}
                      >
                        <span
                          className={cn(
                            'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border',
                            step.done ? 'border-emerald-500 bg-emerald-500 text-white' : isNext ? 'border-accent' : 'border-border-strong',
                          )}
                          aria-hidden="true"
                        >
                          {step.done && <Check className="size-3" strokeWidth={3} />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className={cn('block text-[13px] font-medium', step.done && 'line-through decoration-fg-subtle')}>
                            {step.title} <span className="sr-only">{step.done ? '(done)' : '(to do)'}</span>
                          </span>
                          {!step.done && <span className="block text-xs text-fg-subtle">{step.description}</span>}
                        </span>
                        {!step.done && <ArrowRight className="mt-0.5 size-3.5 shrink-0 text-fg-subtle opacity-0 transition-opacity group-hover:opacity-100" aria-hidden="true" />}
                      </button>
                    </li>
                  )
                })}
              </ol>
            </div>
          </Card>
        </motion.section>
      )}
    </AnimatePresence>
  )
}
