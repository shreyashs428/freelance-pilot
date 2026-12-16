import { ArrowDown, Sparkles, Target } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Skeleton } from '@/components/ui'
import { useNextActions } from '@/features/ai/hooks'
import { SUGGESTED_PROMPTS } from '@/lib/constants'
import { cn } from '@/lib/utils'
import { useChatStore } from './chat-store'
import { ChatInput } from './chat-input'
import { MessageBubble } from './message-bubble'
import { buildSuggestions } from './suggestions'
import { useCopilotContext } from './use-copilot-context'

function EmptyChat({ onPick, compact }: { onPick: (prompt: string) => void; compact?: boolean }) {
  const next = useNextActions(6)
  const suggestions = useMemo(() => buildSuggestions(next.data?.items, SUGGESTED_PROMPTS), [next.data])
  return (
    <div className={cn('flex h-full flex-col items-center justify-center text-center', compact ? 'px-4 py-6' : 'px-6 py-10')}>
      <motion.div
        initial={{ scale: 0.8, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 260, damping: 20 }}
        className="relative mb-4 flex size-14 items-center justify-center rounded-2xl bg-accent-gradient text-white shadow-glow"
      >
        <div className="absolute inset-0 animate-pulse-soft rounded-2xl bg-violet-500/40 blur-xl" aria-hidden="true" />
        <Sparkles className="relative size-6" />
      </motion.div>
      <h2 className={cn('font-semibold tracking-tight', compact ? 'text-base' : 'text-xl')}>How can I help today?</h2>
      <p className="mt-1 max-w-sm text-[13px] text-fg-muted">I can plan your day, analyse your pipeline, draft emails, and create or update tasks — grounded in your own notes and documents.</p>
      <div className={cn('mt-6 grid w-full gap-2', compact ? 'max-w-sm' : 'max-w-xl sm:grid-cols-2')}>
        {suggestions.map((s, i) => (
          <motion.button
            key={s.title}
            type="button"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0, transition: { delay: 0.1 + i * 0.05 } }}
            whileHover={{ y: -2 }}
            onClick={() => onPick(s.prompt)}
            className="rounded-xl border border-border bg-surface p-3 text-left text-[13px] shadow-soft transition-colors hover:border-accent/40 hover:shadow-glow"
          >
            <span className="flex items-center gap-1.5 font-medium text-fg">
              {s.live && <Target className="size-3.5 shrink-0 text-accent" aria-label="From your data" />}
              <span className="truncate">{s.title}</span>
            </span>
            <span className="mt-0.5 line-clamp-1 block text-xs text-fg-subtle">{s.prompt}</span>
          </motion.button>
        ))}
      </div>
    </div>
  )
}

/** Shared chat engine UI used by both the slide-over panel and the /copilot page. */
export function ChatView({ compact, autoFocus }: { compact?: boolean; autoFocus?: boolean }) {
  const messages = useChatStore((s) => s.messages)
  const streaming = useChatStore((s) => s.streaming)
  const loadingHistory = useChatStore((s) => s.loadingHistory)
  const historyError = useChatStore((s) => s.historyError)
  const send = useChatStore((s) => s.send)
  const respond = useChatStore((s) => s.respond)
  const retry = useChatStore((s) => s.retry)
  const stop = useChatStore((s) => s.stop)
  const context = useCopilotContext()
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickRef = useRef(true)
  const [showJump, setShowJump] = useState(false)

  const scrollToBottom = useCallback((smooth = false) => {
    const el = scrollRef.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
  }, [])

  useLayoutEffect(() => {
    if (stickRef.current) scrollToBottom()
  }, [messages, scrollToBottom])

  useEffect(() => {
    stickRef.current = true
    scrollToBottom()
  }, [messages.length, scrollToBottom])

  const onScroll = () => {
    const el = scrollRef.current
    if (!el) return
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    stickRef.current = atBottom
    setShowJump(!atBottom)
  }

  const onSend = (text: string) => {
    stickRef.current = true
    void send(text, context)
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div ref={scrollRef} onScroll={onScroll} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain" role="log" aria-label="Conversation" aria-relevant="additions">
        {loadingHistory ? (
          <div className={cn('space-y-6', compact ? 'p-4' : 'mx-auto max-w-3xl p-6')}>
            {Array.from({ length: 3 }, (_, i) => (
              <div key={i} className="space-y-2">
                <Skeleton className="ml-auto h-8 w-1/2 rounded-2xl" />
                <Skeleton className="h-20 w-5/6 rounded-xl" />
              </div>
            ))}
          </div>
        ) : historyError ? (
          <p className="p-6 text-center text-sm text-rose-600 dark:text-rose-400">{historyError}</p>
        ) : messages.length === 0 ? (
          <EmptyChat onPick={onSend} compact={compact} />
        ) : (
          <div className={cn('space-y-5', compact ? 'p-4' : 'mx-auto max-w-3xl px-4 py-6 sm:px-6')}>
            {messages.map((m, i) => (
              <MessageBubble
                key={m.id}
                m={m}
                isLast={i === messages.length - 1}
                busy={streaming}
                onRespond={(id, approved) => void respond(id, approved, context)}
                onRetry={() => void retry()}
              />
            ))}
          </div>
        )}
      </div>
      <div className={cn('relative shrink-0', compact ? 'border-t border-border p-3' : 'mx-auto w-full max-w-3xl px-4 pb-4 pt-2 sm:px-6')}>
        <AnimatePresence>
          {showJump && messages.length > 0 && (
            <motion.button
              type="button"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 6 }}
              onClick={() => {
                stickRef.current = true
                scrollToBottom(true)
              }}
              className="absolute -top-10 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full border border-border bg-surface px-3 py-1 text-xs font-medium shadow-pop"
            >
              <ArrowDown className="size-3" /> Latest
            </motion.button>
          )}
        </AnimatePresence>
        <ChatInput onSend={onSend} onStop={stop} streaming={streaming} autoFocus={autoFocus} compact={compact} />
        {!compact && <p className="mt-2 text-center text-[11px] text-fg-subtle">Copilot can make mistakes. Destructive actions always ask for your approval.</p>}
      </div>
    </div>
  )
}
