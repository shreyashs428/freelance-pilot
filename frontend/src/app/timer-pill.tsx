import { Play, Square } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useNavigate } from 'react-router-dom'
import { Button, Tooltip } from '@/components/ui'
import { useRunningTimer, useStartTimer, useStopTimer } from '@/features/time/hooks'
import { useNow } from '@/hooks/use-now'
import { formatClock } from '@/lib/format'

export function TimerPill() {
  const { data: running } = useRunningTimer()
  const stop = useStopTimer()
  const start = useStartTimer()
  const navigate = useNavigate()
  const now = useNow(1000, !!running)
  const elapsed = running ? (now - new Date(running.startedAt).getTime()) / 1000 : 0
  const label = running?.taskTitle ?? running?.description ?? running?.projectName ?? 'Timer running'

  return (
    <AnimatePresence mode="wait" initial={false}>
      {running ? (
        <motion.div
          key="running"
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.9 }}
          transition={{ type: 'spring', stiffness: 500, damping: 30 }}
          className="flex h-8 items-center gap-1 rounded-full border border-rose-500/30 bg-rose-500/10 pl-2.5 pr-1 text-rose-700 dark:text-rose-300"
        >
          <button
            type="button"
            onClick={() => navigate('/time')}
            className="flex min-w-0 items-center gap-2 text-[13px] font-medium"
            aria-label={`Timer running: ${label}, ${formatClock(elapsed)}. Open time tracking`}
          >
            <span className="relative flex size-2">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-rose-500 opacity-60" />
              <span className="relative inline-flex size-2 rounded-full bg-rose-500" />
            </span>
            <span className="tabular" aria-live="off">
              {formatClock(elapsed)}
            </span>
            <span className="hidden max-w-36 truncate text-rose-700/80 lg:inline dark:text-rose-300/80">{label}</span>
          </button>
          <Tooltip content="Stop timer">
            <button
              type="button"
              onClick={() => stop.mutate()}
              disabled={stop.isPending}
              className="flex size-6 items-center justify-center rounded-full bg-rose-500 text-white transition-transform hover:scale-105 active:scale-95"
              aria-label="Stop timer"
            >
              <Square className="size-2.5 fill-current" />
            </button>
          </Tooltip>
        </motion.div>
      ) : (
        <motion.div key="idle" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <Tooltip content="Start a timer (s)">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => start.mutate({ billable: true })}
              loading={start.isPending}
              leftIcon={<Play />}
              className="hidden sm:inline-flex"
            >
              Start timer
            </Button>
          </Tooltip>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
