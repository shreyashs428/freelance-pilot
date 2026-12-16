import { AnimatePresence, motion } from 'motion/react'
import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { useFloating } from '@/components/ui/use-floating'
import { SOURCE_TYPE_LABELS } from '@/lib/constants'
import { useUiStore } from '@/stores/ui'
import type { SourceItem } from '@/types'
import { sourceTarget } from './citations'

export function useOpenSource() {
  const navigate = useNavigate()
  const openTask = useUiStore((s) => s.openTask)
  return (source: SourceItem) => {
    const t = sourceTarget(source)
    if (!t) return
    if (t.kind === 'task') openTask(t.id)
    else navigate(t.to)
  }
}

/** Inline `[n]` citation: hover/focus shows a preview, click opens the source entity. */
export function CitationChip({ source, refNum }: { source?: SourceItem; refNum: number }) {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const { pos } = useFloating(anchor, pop, open, 'top')
  const openSource = useOpenSource()
  if (!source) return <sup className="text-[10px] text-fg-subtle">[{refNum}]</sup>
  const show = () => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setOpen(true), 120)
  }
  const hide = () => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setOpen(false), 120)
  }
  return (
    <>
      <button
        ref={anchor}
        type="button"
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        onClick={() => openSource(source)}
        aria-label={`Source ${refNum}: ${source.title}`}
        className="mx-0.5 inline-flex h-[18px] min-w-[18px] -translate-y-px items-center justify-center rounded-md bg-accent-soft px-1 align-middle text-[10px] font-semibold tabular text-accent no-underline ring-1 ring-inset ring-accent/25 transition-colors hover:bg-accent hover:text-white"
      >
        {refNum}
      </button>
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {open && (
              <motion.div
                ref={pop}
                role="tooltip"
                onMouseEnter={show}
                onMouseLeave={hide}
                initial={{ opacity: 0, y: 4, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 4, scale: 0.97 }}
                transition={{ duration: 0.14 }}
                style={{ position: 'fixed', top: pos?.top ?? -9999, left: pos?.left ?? -9999 }}
                className="glass z-[110] w-72 rounded-xl border border-border p-3 shadow-pop"
              >
                <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">
                  <span className="rounded bg-accent-soft px-1.5 py-0.5 text-accent">{refNum}</span>
                  {SOURCE_TYPE_LABELS[source.sourceType] ?? source.sourceType}
                  <span className="ml-auto tabular">{source.score.toFixed(2)}</span>
                </div>
                <p className="mt-1.5 text-[13px] font-semibold leading-snug text-fg">{source.title}</p>
                {source.snippet && <p className="mt-1 line-clamp-4 text-xs leading-relaxed text-fg-muted">{source.snippet}</p>}
                <p className="mt-2 text-[11px] font-medium text-accent">Click to open →</p>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </>
  )
}
