import { AnimatePresence, motion } from 'motion/react'
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useClickOutside } from '@/hooks/use-click-outside'
import { cn } from '@/lib/utils'
import { useFloating, type Placement } from './use-floating'

export type MenuItem =
  | { type?: 'item'; label: string; icon?: ReactNode; onSelect: () => void; danger?: boolean; disabled?: boolean; shortcut?: string; checked?: boolean }
  | { type: 'separator' }
  | { type: 'label'; label: string }

export function DropdownMenu({
  trigger,
  items,
  placement = 'bottom-end',
  className,
  label,
}: {
  trigger: (props: { ref: React.RefObject<HTMLButtonElement | null>; onClick: () => void; 'aria-expanded': boolean; 'aria-haspopup': 'menu'; 'aria-controls': string }) => ReactNode
  items: MenuItem[]
  placement?: Placement
  className?: string
  label?: string
}) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const { pos } = useFloating(triggerRef, menuRef, open, placement)
  const close = useCallback(() => setOpen(false), [])
  const refs = useRef([triggerRef, menuRef]).current
  useClickOutside(refs, close, open)

  useEffect(() => {
    if (!open) return
    const raf = requestAnimationFrame(() => menuRef.current?.querySelector<HTMLElement>('[role^="menuitem"]:not([disabled])')?.focus())
    return () => cancelAnimationFrame(raf)
  }, [open])

  const onKeyDown = (e: React.KeyboardEvent) => {
    const els = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([disabled])') ?? [])
    const idx = els.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      els[(idx + 1) % els.length]?.focus()
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      els[(idx - 1 + els.length) % els.length]?.focus()
    } else if (e.key === 'Home') {
      e.preventDefault()
      els[0]?.focus()
    } else if (e.key === 'End') {
      e.preventDefault()
      els[els.length - 1]?.focus()
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
      triggerRef.current?.focus()
    }
  }

  return (
    <>
      {trigger({ ref: triggerRef, onClick: () => setOpen((o) => !o), 'aria-expanded': open, 'aria-haspopup': 'menu', 'aria-controls': id })}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {open && (
              <motion.div
                ref={menuRef}
                id={id}
                role="menu"
                aria-label={label}
                onKeyDown={onKeyDown}
                initial={{ opacity: 0, y: -4, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -4, scale: 0.97 }}
                transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
                style={{ position: 'fixed', top: pos?.top ?? -9999, left: pos?.left ?? -9999 }}
                className={cn('glass z-[90] min-w-44 rounded-xl border border-border p-1 shadow-pop', className)}
              >
                {items.map((item, i) => {
                  if (item.type === 'separator') return <div key={i} className="my-1 h-px bg-border" role="separator" />
                  if (item.type === 'label')
                    return (
                      <div key={i} className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-fg-subtle">
                        {item.label}
                      </div>
                    )
                  return (
                    <button
                      key={i}
                      type="button"
                      role={item.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'}
                      aria-checked={item.checked}
                      disabled={item.disabled}
                      onClick={() => {
                        setOpen(false)
                        item.onSelect()
                      }}
                      className={cn(
                        'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] outline-none transition-colors disabled:opacity-50 [&_svg]:size-4',
                        item.danger
                          ? 'text-rose-600 hover:bg-rose-500/10 focus:bg-rose-500/10 dark:text-rose-400'
                          : 'text-fg hover:bg-surface-2 focus:bg-surface-2',
                      )}
                    >
                      {item.icon && <span className={cn(!item.danger && 'text-fg-subtle')}>{item.icon}</span>}
                      <span className="flex-1 truncate">{item.label}</span>
                      {item.checked && <span className="size-1.5 rounded-full bg-accent" aria-hidden="true" />}
                      {item.shortcut && <span className="text-[11px] text-fg-subtle">{item.shortcut}</span>}
                    </button>
                  )
                })}
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </>
  )
}
