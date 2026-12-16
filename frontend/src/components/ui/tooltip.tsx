import { AnimatePresence, motion } from 'motion/react'
import { cloneElement, isValidElement, useId, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/lib/utils'
import { useFloating, type Placement } from './use-floating'

interface TriggerProps {
  onMouseEnter?: (e: React.MouseEvent) => void
  onMouseLeave?: (e: React.MouseEvent) => void
  onFocus?: (e: React.FocusEvent) => void
  onBlur?: (e: React.FocusEvent) => void
  'aria-describedby'?: string
}

export function Tooltip({
  content,
  children,
  placement = 'top',
  delay = 350,
  className,
}: {
  content: ReactNode
  children: ReactElement<TriggerProps>
  placement?: Placement
  delay?: number
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const anchor = useRef<HTMLSpanElement>(null)
  const floating = useRef<HTMLDivElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const { pos } = useFloating(anchor, floating, open, placement)

  const show = () => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setOpen(true), delay)
  }
  const hide = () => {
    clearTimeout(timer.current)
    setOpen(false)
  }

  if (!content || !isValidElement(children)) return children

  const p = children.props
  const trigger = cloneElement(children, {
    onMouseEnter: (e: React.MouseEvent) => {
      p.onMouseEnter?.(e)
      show()
    },
    onMouseLeave: (e: React.MouseEvent) => {
      p.onMouseLeave?.(e)
      hide()
    },
    onFocus: (e: React.FocusEvent) => {
      p.onFocus?.(e)
      show()
    },
    onBlur: (e: React.FocusEvent) => {
      p.onBlur?.(e)
      hide()
    },
    'aria-describedby': open ? id : p['aria-describedby'],
  })

  return (
    <>
      <span ref={anchor} className="inline-flex max-w-full">
        {trigger}
      </span>
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {open && (
              <motion.div
                ref={floating}
                id={id}
                role="tooltip"
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.96 }}
                transition={{ duration: 0.12 }}
                style={{ position: 'fixed', top: pos?.top ?? -9999, left: pos?.left ?? -9999 }}
                className={cn(
                  'pointer-events-none z-[100] max-w-xs rounded-md border border-border bg-surface px-2 py-1 text-xs font-medium text-fg shadow-pop',
                  className,
                )}
              >
                {content}
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </>
  )
}
