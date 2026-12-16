import { AlertTriangle, RotateCw, Sparkles } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useMemo } from 'react'
import type { Components } from 'react-markdown'
import { Markdown } from '@/components/markdown'
import { Avatar, Button } from '@/components/ui'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth'
import { hasSavedChanges, type AssistantMessage, type UiMessage } from './chat-reducer'
import { CitationChip } from './citation-chip'
import { citeRefFromHref, linkifyCitations } from './citations'
import { ConfirmCard } from './confirm-card'
import { MessageActions } from './message-actions'
import { PlanCard } from './plan-card'
import { SourcesFooter } from './sources-footer'
import { ToolSteps } from './tool-steps'
import { TypingIndicator } from './typing-indicator'

function AssistantBody({ m, onRespond, onRetry, busy, isLast }: { m: AssistantMessage; onRespond: (id: string, approved: boolean) => void; onRetry: () => void; busy: boolean; isLast: boolean }) {
  const components = useMemo<Components>(
    () => ({
      a: ({ href, children, ...props }) => {
        const ref = citeRefFromHref(href)
        if (ref !== null) return <CitationChip refNum={ref} source={m.sources.find((s) => s.ref === ref)} />
        return (
          <a href={href} target={href?.startsWith('http') ? '_blank' : undefined} rel="noreferrer noopener" {...props}>
            {children}
          </a>
        )
      },
    }),
    [m.sources],
  )
  const text = useMemo(() => linkifyCitations(m.content, m.sources), [m.content, m.sources])
  const thinking = m.streaming && !m.content && !m.status && !m.steps.some((s) => s.state === 'pending')
  // After a write step finished, Retry/Regenerate would replay the request and repeat it: offer "continue" instead.
  const saved = !m.streaming && (!!m.error || m.stopped) && hasSavedChanges(m)
  const savedHint = saved && isLast && !(m.error ?? '').includes('continue')

  return (
    <div className="min-w-0 flex-1 space-y-2.5">
      {m.plan && m.plan.length > 0 && <PlanCard steps={m.plan} streaming={m.streaming} />}
      {m.steps.length > 0 && <ToolSteps steps={m.steps} streaming={m.streaming} />}
      <AnimatePresence mode="wait">
        {m.status && m.streaming && (
          <motion.p
            key={m.status}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.18 }}
            className="flex items-center gap-2 text-xs font-medium text-fg-muted"
            role="status"
          >
            <span className="relative flex size-2">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-accent opacity-60" />
              <span className="relative inline-flex size-2 rounded-full bg-accent" />
            </span>
            <span className="bg-gradient-to-r from-fg-muted via-fg to-fg-muted bg-[length:200%_100%] bg-clip-text text-transparent [animation:shimmer_2s_linear_infinite]">{m.status}</span>
          </motion.p>
        )}
      </AnimatePresence>
      {thinking && <TypingIndicator />}
      {m.content && (
        <div aria-live="polite" aria-busy={m.streaming} aria-atomic="false">
          <Markdown className={cn(m.streaming && 'stream-caret')} components={components}>
            {text}
          </Markdown>
        </div>
      )}
      {m.confirm && <ConfirmCard confirm={m.confirm} onRespond={(approved) => onRespond(m.confirm!.id, approved)} disabled={busy || !isLast} />}
      {m.stopped && !m.error && <p className="text-xs italic text-fg-subtle">Stopped.</p>}
      {m.error && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/5 px-3 py-2 text-[13px] text-rose-700 dark:text-rose-300">
          <AlertTriangle className="size-4 shrink-0" />
          <span className="min-w-0 flex-1">{m.error}</span>
          {isLast && !saved && (
            <Button size="xs" variant="ghost" leftIcon={<RotateCw />} onClick={onRetry} disabled={busy}>
              Retry
            </Button>
          )}
        </div>
      )}
      {savedHint && (
        <p className="text-xs text-fg-muted">The changes above were already saved. Ask me to continue instead of sending the request again.</p>
      )}
      {m.stopped && isLast && !m.error && !saved && (
        <Button size="xs" variant="ghost" leftIcon={<RotateCw />} onClick={onRetry} disabled={busy}>
          Regenerate
        </Button>
      )}
      {!m.streaming && m.sources.length > 0 && <SourcesFooter sources={m.sources} />}
      {!m.streaming && m.content && !m.error && <MessageActions m={m} />}
    </div>
  )
}

export function MessageBubble({ m, onRespond, onRetry, busy, isLast }: { m: UiMessage; onRespond: (id: string, approved: boolean) => void; onRetry: () => void; busy: boolean; isLast: boolean }) {
  const user = useAuthStore((s) => s.user)
  if (m.role === 'user') {
    return (
      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} className="flex justify-end gap-2.5">
        <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-accent-gradient px-3.5 py-2 text-[13px] leading-relaxed text-white shadow-[0_6px_20px_-8px_rgb(99_102_241/0.6)]">{m.content}</div>
        <Avatar name={user?.name ?? 'You'} size="sm" className="hidden sm:inline-flex" />
      </motion.div>
    )
  }
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} className="flex gap-2.5" aria-label="Copilot message">
      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent-gradient text-white shadow-glow">
        <Sparkles className="size-3.5" />
      </span>
      <AssistantBody m={m} onRespond={onRespond} onRetry={onRetry} busy={busy} isLast={isLast} />
    </motion.div>
  )
}
