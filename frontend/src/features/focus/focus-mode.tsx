import { Coffee, Minimize2, Pause, Play, Plus, SkipForward, Square, Target } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { Button, Tooltip } from '@/components/ui'
import { useRunningTimer, useStartTimer, useStopTimer } from '@/features/time/hooks'
import { useFocusTrap } from '@/hooks/use-focus-trap'
import { useNow } from '@/hooks/use-now'
import { formatClock } from '@/lib/format'
import { cn } from '@/lib/utils'
import { isPaused, isPhaseOver, phaseEndsAt, progress, remainingMs, type FocusSession } from './focus-machine'
import { useFocusStore } from './focus-store'

function Ring({ value, size, stroke, className, children }: { value: number; size: number; stroke: number; className?: string; children?: React.ReactNode }) {
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  return (
    <div className={cn('relative grid place-items-center', className)} style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-border" />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          className="stroke-accent"
          strokeDasharray={c}
          animate={{ strokeDashoffset: c * (1 - value) }}
          transition={{ duration: 0.6, ease: 'linear' }}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center">{children}</div>
    </div>
  )
}

/**
 * Keeps the session ticking (phase changes, toasts) and the time tracker in sync: a focus round on a
 * task tracks time against it, a break or pause stops that timer. Mounted once in the app layout.
 */
function FocusController({ session, now }: { session: FocusSession | null; now: number }) {
  const skip = useFocusStore((s) => s.skip)
  const timer = useRunningTimer()
  const start = useStartTimer()
  const stop = useStopTimer()
  const startedKey = useRef<string | null>(null)
  const trackingTask = useRef<string | null>(null)

  const phaseOver = !!session && !isPaused(session) && isPhaseOver(session, now)
  // A focus round on a task tracks time against it; the moment the round is over it no longer does.
  const tracking = !!session?.taskId && session.phase === 'focus' && !isPaused(session) && !phaseOver

  useEffect(() => {
    if (!session || !phaseOver) return
    const focusTask = session.phase === 'focus' ? session.taskId : null
    // Wait for the running timer before moving on, so a round that ended while the app was closed still stops it.
    if (focusTask && !timer.isFetched) return
    if (focusTask && timer.data?.taskId === focusTask) {
      // Stop the round's time when the round ended, not now: the app may have been closed for hours since.
      stop.mutate({ endedAt: new Date(phaseEndsAt(session)).toISOString() })
      trackingTask.current = null
      startedKey.current = null
    }
    skip()
    if (session.phase === 'focus') toast.success('Focus round done. Take a break', { description: session.title })
    else toast('Break over. Back to it', { description: session.title })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- stop is stable enough; react to the session and the clock
  }, [session, phaseOver, skip, timer.isFetched, timer.data?.taskId])

  const key = session ? `${session.rounds}:${session.startedAt}` : null
  useEffect(() => {
    if (!timer.isFetched) return
    if (tracking && session?.taskId) {
      trackingTask.current = session.taskId
      if (startedKey.current !== key) {
        startedKey.current = key
        if (timer.data?.taskId !== session.taskId) start.mutate({ taskId: session.taskId, projectId: session.projectId, billable: true })
      }
    } else if (trackingTask.current) {
      if (timer.data?.taskId === trackingTask.current) stop.mutate()
      trackingTask.current = null
      startedKey.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only react to phase/pause changes
  }, [tracking, key, timer.isFetched])

  return null
}

export function FocusLayer() {
  const session = useFocusStore((s) => s.session)
  const expanded = useFocusStore((s) => s.expanded)
  const now = useNow(1000, !!session && !isPaused(session))

  useEffect(() => {
    if (!session) return
    const prev = document.title
    document.title = `${formatClock(Math.ceil(remainingMs(session, now) / 1000))} · ${session.phase === 'focus' ? 'Focus' : 'Break'}`
    return () => {
      document.title = prev
    }
  }, [session, now])

  const paused = session ? isPaused(session) : false
  const left = session ? Math.ceil(remainingMs(session, now) / 1000) : 0
  const pct = session ? progress(session, now) : 0

  return (
    <>
      <FocusController session={session} now={now} />
      <AnimatePresence>
        {session && expanded && (
          <FocusOverlay key="focus-overlay" session={session} paused={paused} left={left} pct={pct} />
        )}
      </AnimatePresence>
    </>
  )
}

/**
 * Full-screen focus view. A real modal: focus stays inside (and comes back where it was), Escape minimises
 * it, and the app's single-key shortcuts are off while it is open, so they can't open a dialog behind it.
 */
function FocusOverlay({ session, paused, left, pct }: { session: FocusSession; paused: boolean; left: number; pct: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const actions = useFocusStore.getState
  useFocusTrap(ref, true, () => actions().setExpanded(false))
  return (
    <motion.div
      ref={ref}
      data-focus-trap=""
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Focus mode"
      onKeyDown={(e) => {
        // Space pauses or resumes, except on a control, which Space already presses.
        if (e.key !== ' ' || e.ctrlKey || e.metaKey || e.altKey) return
        if ((e.target as HTMLElement).closest('button, a, input, textarea, select, [role="button"]')) return
        e.preventDefault()
        if (paused) actions().resume()
        else actions().pause()
      }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[90] grid place-items-center bg-bg/85 p-6 backdrop-blur-xl"
    >
      <motion.div initial={{ scale: 0.94, y: 12 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.96, opacity: 0 }} transition={{ type: 'spring', stiffness: 260, damping: 26 }} className="flex w-full max-w-md flex-col items-center text-center">
        <span className={cn('mb-4 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold uppercase tracking-wider', session.phase === 'focus' ? 'bg-accent-soft text-accent' : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400')}>
          {session.phase === 'focus' ? <Target className="size-3.5" /> : <Coffee className="size-3.5" />}
          {session.phase === 'focus' ? `Focus · round ${session.rounds + 1}` : 'Break'}
        </span>
        <Ring value={pct} size={260} stroke={10}>
          <div>
            <div className={cn('text-6xl font-semibold tracking-tight tabular', paused && 'animate-pulse text-fg-muted')} aria-live="off">
              {formatClock(left)}
            </div>
            <div className="mt-1 text-xs text-fg-subtle">{paused ? 'Paused' : session.phase === 'focus' ? 'until your break' : 'until the next round'}</div>
          </div>
        </Ring>
        <h2 className="mt-6 line-clamp-2 text-lg font-semibold">{session.title}</h2>
        {session.taskId && <p className="mt-1 text-xs text-fg-subtle">Time is tracked to this task while you focus.</p>}
        <div className="mt-2 flex gap-1.5" aria-label={`${session.rounds} rounds completed`}>
          {Array.from({ length: session.settings.roundsBeforeLongBreak }, (_, i) => (
            <span key={i} className={cn('size-2 rounded-full transition-colors', i < session.rounds % session.settings.roundsBeforeLongBreak || (session.rounds > 0 && session.rounds % session.settings.roundsBeforeLongBreak === 0 && session.phase === 'break') ? 'bg-accent' : 'bg-border')} />
          ))}
        </div>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-2">
          <Button variant="primary" size="lg" leftIcon={paused ? <Play /> : <Pause />} onClick={() => (paused ? actions().resume() : actions().pause())}>
            {paused ? 'Resume' : 'Pause'}
          </Button>
          <Button variant="secondary" size="lg" leftIcon={<Plus />} onClick={() => actions().extend(5)}>
            5 min
          </Button>
          <Button variant="secondary" size="lg" leftIcon={<SkipForward />} onClick={() => actions().skip()}>
            {session.phase === 'focus' ? 'Break' : 'Focus'}
          </Button>
        </div>
        <div className="mt-3 flex gap-2">
          <Button variant="ghost" size="sm" leftIcon={<Minimize2 />} onClick={() => actions().setExpanded(false)}>
            Minimise
          </Button>
          <Button variant="ghost" size="sm" leftIcon={<Square />} className="text-rose-600 dark:text-rose-400" onClick={() => actions().stop()}>
            End session
          </Button>
        </div>
      </motion.div>
    </motion.div>
  )
}

/** Compact countdown for the top bar while a session runs minimised. */
export function FocusChip() {
  const session = useFocusStore((s) => s.session)
  const setExpanded = useFocusStore((s) => s.setExpanded)
  const now = useNow(1000, !!session && !isPaused(session))
  return (
    <AnimatePresence initial={false}>
      {session && (
        <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }}>
          <Tooltip content="Open focus mode">
            <button
              type="button"
              onClick={() => setExpanded(true)}
              className={cn(
                'flex h-8 items-center gap-1.5 rounded-full border pl-1 pr-2.5 text-[13px] font-medium tabular transition-colors',
                session.phase === 'focus' ? 'border-accent/30 bg-accent-soft text-accent' : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
              )}
              aria-label={`Focus ${session.phase}: ${formatClock(Math.ceil(remainingMs(session, now) / 1000))} left. Open focus mode`}
            >
              <Ring value={progress(session, now)} size={24} stroke={3}>
                {session.phase === 'focus' ? <Target className="size-3" /> : <Coffee className="size-3" />}
              </Ring>
              {formatClock(Math.ceil(remainingMs(session, now) / 1000))}
            </button>
          </Tooltip>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
