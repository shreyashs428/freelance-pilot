import { Maximize2, Plus, Sparkles, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Button, Tooltip } from '@/components/ui'
import { useAiEnabled } from '@/features/ai/hooks'
import { useUiStore } from '@/stores/ui'
import { ChatView } from './chat-view'
import { useChatStore } from './chat-store'
import { useCopilotContext } from './use-copilot-context'

/**
 * Non-modal slide-over so the page stays visible (and live-updates) while the agent works.
 * Esc closes it; focus moves to the input on open and back to the trigger on close.
 */
export function CopilotPanel() {
  const ai = useAiEnabled()
  const open = useUiStore((s) => s.copilotOpen)
  const setOpen = useUiStore((s) => s.setCopilot)
  const reset = useChatStore((s) => s.reset)
  const conversationId = useChatStore((s) => s.conversationId)
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const ctx = useCopilotContext()
  const panelRef = useRef<HTMLElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  const visible = ai && open && !pathname.startsWith('/copilot')

  useEffect(() => {
    if (pathname.startsWith('/copilot') && open) setOpen(false)
  }, [pathname, open, setOpen])

  useEffect(() => {
    if (!visible) return
    returnFocus.current = document.activeElement as HTMLElement | null
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (document.querySelector('[data-focus-trap][aria-modal="true"]')) return
      if (panelRef.current?.contains(document.activeElement) || document.activeElement === document.body) {
        e.preventDefault()
        setOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      returnFocus.current?.focus?.({ preventScroll: true })
    }
  }, [visible, setOpen])

  const contextLabel = ctx.entityType ? `Looking at this ${ctx.entityType}` : null

  return (
    <AnimatePresence>
      {visible && (
        <motion.aside
          ref={panelRef}
          role="complementary"
          aria-label="AI copilot"
          initial={{ x: '100%', opacity: 0.6 }}
          animate={{ x: 0, opacity: 1 }}
          exit={{ x: '100%', opacity: 0.6, transition: { duration: 0.2 } }}
          transition={{ type: 'spring', stiffness: 380, damping: 38 }}
          className="glass fixed inset-y-0 right-0 z-[60] flex w-full flex-col border-l border-border shadow-pop sm:w-[420px]"
        >
          <header className="flex items-center gap-2 border-b border-border px-4 py-3">
            <span className="flex size-7 items-center justify-center rounded-lg bg-accent-gradient text-white">
              <Sparkles className="size-3.5" />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold">Copilot</h2>
              {contextLabel && <p className="truncate text-[11px] text-fg-subtle">{contextLabel}</p>}
            </div>
            <Tooltip content="New chat">
              <Button size="icon-sm" variant="ghost" aria-label="New chat" onClick={reset}>
                <Plus />
              </Button>
            </Tooltip>
            <Tooltip content="Open full page">
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Open copilot full page"
                onClick={() => {
                  setOpen(false)
                  navigate(conversationId ? `/copilot/${conversationId}` : '/copilot')
                }}
              >
                <Maximize2 />
              </Button>
            </Tooltip>
            <Button size="icon-sm" variant="ghost" aria-label="Close copilot" onClick={() => setOpen(false)}>
              <X />
            </Button>
          </header>
          <div className="min-h-0 flex-1">
            <ChatView compact autoFocus />
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  )
}
