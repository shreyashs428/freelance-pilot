import { AlertTriangle, ArrowRight, RefreshCw, Sparkles } from 'lucide-react'
import { motion } from 'motion/react'
import { Link } from 'react-router-dom'
import { Button, Card, SkeletonText } from '@/components/ui'
import { useBriefing } from '@/features/ai/hooks'
import { errorMessage } from '@/lib/api'
import { useUiStore } from '@/stores/ui'

export function BriefingCard() {
  const briefing = useBriefing(true)
  const openTask = useUiStore((s) => s.openTask)
  const b = briefing.data
  return (
    <Card className="relative overflow-hidden">
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-indigo-500/[0.08] via-violet-500/[0.05] to-transparent" aria-hidden="true" />
      <div className="pointer-events-none absolute -right-20 -top-20 size-56 animate-float rounded-full bg-violet-500/20 blur-3xl" aria-hidden="true" />
      <div className="relative p-4 sm:p-5">
        <div className="flex items-center gap-2">
          <span className="flex size-7 items-center justify-center rounded-lg bg-accent-gradient text-white shadow-glow">
            <Sparkles className="size-3.5" />
          </span>
          <h2 className="text-sm font-semibold">Daily briefing</h2>
          <Button size="icon-xs" variant="ghost" className="ml-auto" aria-label="Refresh briefing" onClick={() => briefing.refetch()} disabled={briefing.isFetching}>
            <RefreshCw className={briefing.isFetching ? 'animate-spin' : undefined} />
          </Button>
        </div>
        {briefing.isLoading || (briefing.isFetching && !b) ? (
          <div className="mt-4 space-y-4" aria-busy="true" aria-label="Preparing your briefing">
            <SkeletonText lines={2} />
            <SkeletonText lines={3} />
          </div>
        ) : briefing.isError ? (
          <p className="mt-3 text-[13px] text-fg-muted">
            {errorMessage(briefing.error, 'Briefing unavailable right now.')}{' '}
            <button className="font-medium text-accent hover:underline" onClick={() => briefing.refetch()}>
              Try again
            </button>
          </p>
        ) : b ? (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="mt-3 space-y-4">
            <div>
              <p className="text-[15px] font-medium">{b.greeting}</p>
              <p className="mt-1 text-[13px] leading-relaxed text-fg-muted">{b.summary}</p>
            </div>
            {b.focus.length > 0 && (
              <ol className="space-y-2">
                {b.focus.map((f, i) => {
                  const inner = (
                    <>
                      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[11px] font-semibold text-accent">{i + 1}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13px] font-medium">{f.title}</span>
                        <span className="block text-xs text-fg-subtle">{f.reason}</span>
                      </span>
                      {(f.taskId || f.prospectId) && <ArrowRight className="mt-0.5 size-3.5 shrink-0 text-fg-subtle opacity-0 transition-opacity group-hover:opacity-100" />}
                    </>
                  )
                  return (
                    <motion.li key={i} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0, transition: { delay: 0.05 * i } }}>
                      {f.taskId ? (
                        <button type="button" onClick={() => openTask(f.taskId!)} className="group flex w-full gap-2.5 rounded-lg p-1.5 text-left hover:bg-surface-2/70">
                          {inner}
                        </button>
                      ) : f.prospectId ? (
                        <Link to={`/prospects/${f.prospectId}`} className="group flex gap-2.5 rounded-lg p-1.5 hover:bg-surface-2/70">
                          {inner}
                        </Link>
                      ) : (
                        <div className="flex gap-2.5 p-1.5">{inner}</div>
                      )}
                    </motion.li>
                  )
                })}
              </ol>
            )}
            {b.warnings.length > 0 && (
              <ul className="space-y-1">
                {b.warnings.map((w, i) => (
                  <li key={i} className="flex items-start gap-2 rounded-lg bg-amber-500/8 px-2.5 py-1.5 text-xs text-amber-800 dark:text-amber-200">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" /> {w}
                  </li>
                ))}
              </ul>
            )}
          </motion.div>
        ) : null}
      </div>
    </Card>
  )
}
