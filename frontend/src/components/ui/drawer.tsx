import { X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useFocusTrap } from '@/hooks/use-focus-trap'
import { cn } from '@/lib/utils'
import { Button } from './button'

export interface DrawerProps {
  open: boolean
  onClose: () => void
  title?: ReactNode
  description?: ReactNode
  children?: ReactNode
  footer?: ReactNode
  side?: 'right' | 'left'
  className?: string
  headerActions?: ReactNode
  ariaLabel?: string
  /** Non-modal drawers leave the page interactive (no backdrop, no focus trap). */
  modal?: boolean
}

export function Drawer(props: DrawerProps) {
  if (typeof document === 'undefined') return null
  return createPortal(<AnimatePresence>{props.open && <DrawerPanel {...props} />}</AnimatePresence>, document.body)
}

function DrawerPanel({ onClose, title, description, children, footer, side = 'right', className, headerActions, ariaLabel, modal = true }: DrawerProps) {
  const ref = useRef<HTMLDivElement>(null)
  const titleId = useId()
  useFocusTrap(ref, modal, onClose)
  const fromX = side === 'right' ? '100%' : '-100%'

  return (
    <div className={cn('fixed inset-0 z-[70] flex', side === 'right' ? 'justify-end' : 'justify-start', !modal && 'pointer-events-none')}>
      {modal && (
        <motion.div
          className="absolute inset-0 bg-black/40 backdrop-blur-[1px]"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          onClick={onClose}
          aria-hidden="true"
        />
      )}
      <motion.aside
        ref={ref}
        role="dialog"
        aria-modal={modal || undefined}
        data-focus-trap={modal ? '' : undefined}
        aria-labelledby={title ? titleId : undefined}
        aria-label={!title ? ariaLabel : undefined}
        tabIndex={-1}
        initial={{ x: fromX }}
        animate={{ x: 0 }}
        exit={{ x: fromX, transition: { duration: 0.2, ease: [0.4, 0, 1, 1] } }}
        transition={{ type: 'spring', stiffness: 380, damping: 38 }}
        className={cn(
          'pointer-events-auto relative flex h-full w-full max-w-lg flex-col border-border bg-surface shadow-pop outline-none',
          side === 'right' ? 'border-l' : 'border-r',
          className,
        )}
      >
        {title !== undefined && (
          <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
            <div className="min-w-0 flex-1">
              <h2 id={titleId} className="truncate text-base font-semibold tracking-tight">
                {title}
              </h2>
              {description && <p className="mt-0.5 text-[13px] text-fg-subtle">{description}</p>}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {headerActions}
              <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close panel">
                <X />
              </Button>
            </div>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
        {footer && <div className="border-t border-border px-5 py-3">{footer}</div>}
      </motion.aside>
    </div>
  )
}
