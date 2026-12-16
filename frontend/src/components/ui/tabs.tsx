import { motion } from 'motion/react'
import { useId, useRef, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

export interface TabItem<V extends string> {
  value: V
  label: ReactNode
  icon?: ReactNode
  count?: number
}

export function Tabs<V extends string>({
  items,
  value,
  onChange,
  variant = 'pill',
  className,
  label,
  idPrefix,
}: {
  items: TabItem<V>[]
  value: V
  onChange: (value: V) => void
  variant?: 'pill' | 'underline'
  className?: string
  label: string
  idPrefix?: string
}) {
  const uid = useId()
  const prefix = idPrefix ?? uid
  const listRef = useRef<HTMLDivElement>(null)

  const onKeyDown = (e: React.KeyboardEvent) => {
    const idx = items.findIndex((i) => i.value === value)
    let next = idx
    if (e.key === 'ArrowRight') next = (idx + 1) % items.length
    else if (e.key === 'ArrowLeft') next = (idx - 1 + items.length) % items.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = items.length - 1
    else return
    e.preventDefault()
    onChange(items[next].value)
    requestAnimationFrame(() => listRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus())
  }

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn(
        'relative inline-flex max-w-full items-center overflow-x-auto scrollbar-none',
        variant === 'pill' ? 'gap-0.5 rounded-lg border border-border bg-surface-2 p-0.5' : 'gap-4 border-b border-border',
        className,
      )}
    >
      {items.map((item) => {
        const active = item.value === value
        return (
          <button
            key={item.value}
            type="button"
            role="tab"
            id={`${prefix}-tab-${item.value}`}
            aria-selected={active}
            aria-controls={`${prefix}-panel-${item.value}`}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(item.value)}
            className={cn(
              'relative inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[13px] font-medium transition-colors [&_svg]:size-3.5',
              variant === 'pill' ? 'h-7 rounded-md px-2.5' : 'h-9 px-0.5',
              active ? 'text-fg' : 'text-fg-subtle hover:text-fg',
            )}
          >
            {active && (
              <motion.span
                layoutId={`${prefix}-indicator`}
                className={cn(
                  'absolute',
                  variant === 'pill' ? 'inset-0 rounded-md border border-border bg-surface shadow-soft' : 'inset-x-0 -bottom-px h-0.5 rounded-full bg-accent',
                )}
                transition={{ type: 'spring', stiffness: 500, damping: 38 }}
              />
            )}
            <span className="relative inline-flex items-center gap-1.5">
              {item.icon}
              {item.label}
              {item.count !== undefined && <span className="tabular text-[11px] text-fg-subtle">{item.count}</span>}
            </span>
          </button>
        )
      })}
    </div>
  )
}
