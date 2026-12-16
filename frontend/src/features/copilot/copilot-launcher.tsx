import { Sparkles } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useLocation } from 'react-router-dom'
import { useAiEnabled } from '@/features/ai/hooks'
import { MOD_LABEL } from '@/hooks/use-hotkeys'
import { useUiStore } from '@/stores/ui'
import { useChatStore } from './chat-store'

/** Floating action button (bottom-right). Hidden when AI is disabled or on /copilot. */
export function CopilotLauncher() {
  const ai = useAiEnabled()
  const open = useUiStore((s) => s.copilotOpen)
  const toggle = useUiStore((s) => s.toggleCopilot)
  const streaming = useChatStore((s) => s.streaming)
  const { pathname } = useLocation()
  const visible = ai && !open && !pathname.startsWith('/copilot')
  return (
    <AnimatePresence>
      {visible && (
        <motion.button
          type="button"
          onClick={toggle}
          initial={{ scale: 0, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0, opacity: 0 }}
          whileHover={{ scale: 1.06 }}
          whileTap={{ scale: 0.94 }}
          transition={{ type: 'spring', stiffness: 400, damping: 22 }}
          aria-label={`Open AI copilot (${MOD_LABEL}+J)`}
          title={`Copilot · ${MOD_LABEL}+J`}
          className="fixed bottom-20 right-4 z-40 flex size-13 items-center justify-center rounded-full bg-accent-gradient text-white shadow-[0_12px_32px_-8px_rgb(99_102_241/0.75)] md:bottom-6 md:right-6"
        >
          <span className="absolute inset-0 rounded-full bg-violet-500/40 blur-md" aria-hidden="true" />
          {streaming && <span className="absolute inset-0 animate-ping rounded-full bg-violet-400/40" aria-hidden="true" />}
          <Sparkles className="relative size-5" />
        </motion.button>
      )}
    </AnimatePresence>
  )
}
