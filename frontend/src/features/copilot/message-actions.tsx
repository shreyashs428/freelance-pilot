import { Check, ChevronDown, Copy, ThumbsDown, ThumbsUp } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Tooltip } from '@/components/ui'
import { toastError } from '@/lib/optimistic'
import { cn } from '@/lib/utils'
import type { MessageFeedback } from '@/types'
import type { AssistantMessage } from './chat-reducer'
import { useChatStore } from './chat-store'
import { RunDetails } from './run-details'
import { runSummary } from './run-summary'

const iconBtn = 'flex size-7 items-center justify-center rounded-md text-fg-subtle transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-ring [&_svg]:size-3.5'

/** Footer under a finished assistant message: copy, feedback, and the run-details panel. */
export function MessageActions({ m }: { m: AssistantMessage }) {
  const rate = useChatStore((s) => s.rate)
  const [copied, setCopied] = useState(false)
  const [open, setOpen] = useState(false)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(m.content)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error('Couldn’t copy to the clipboard')
    }
  }

  const onRate = (value: MessageFeedback) => {
    rate(m.id, value).catch((e) => toastError(e, 'Couldn’t save your feedback'))
  }

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-0.5">
        <Tooltip content={copied ? 'Copied' : 'Copy'}>
          <button type="button" className={iconBtn} onClick={() => void copy()} aria-label="Copy message">
            {copied ? <Check className="text-emerald-500" /> : <Copy />}
          </button>
        </Tooltip>
        {m.serverId && (
          <>
            <Tooltip content="Good answer">
              <button type="button" className={cn(iconBtn, m.feedback === 'up' && 'text-emerald-600 dark:text-emerald-400')} onClick={() => onRate('up')} aria-label="Good answer" aria-pressed={m.feedback === 'up'}>
                <ThumbsUp className={cn(m.feedback === 'up' && 'fill-current')} />
              </button>
            </Tooltip>
            <Tooltip content="Bad answer">
              <button type="button" className={cn(iconBtn, m.feedback === 'down' && 'text-rose-600 dark:text-rose-400')} onClick={() => onRate('down')} aria-label="Bad answer" aria-pressed={m.feedback === 'down'}>
                <ThumbsDown className={cn(m.feedback === 'down' && 'fill-current')} />
              </button>
            </Tooltip>
          </>
        )}
        {m.run && (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            className="ml-1 flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-fg-subtle transition-colors hover:bg-surface-2 hover:text-fg"
          >
            <span className="tabular">{runSummary(m.run)}</span>
            <ChevronDown className={cn('size-3 transition-transform', open && 'rotate-180')} />
            <span className="sr-only">{open ? 'Hide run details' : 'Show run details'}</span>
          </button>
        )}
      </div>
      <AnimatePresence initial={false}>
        {open && m.run && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.18 }} className="overflow-hidden">
            <RunDetails run={m.run} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
