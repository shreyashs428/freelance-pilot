import { motion } from 'motion/react'
import { cn } from '@/lib/utils'

export function Switch({
  checked,
  onChange,
  label,
  className,
  disabled,
  id,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  className?: string
  disabled?: boolean
  id?: string
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-transparent p-0.5 transition-colors duration-200 disabled:opacity-50',
        checked ? 'bg-accent-gradient justify-end' : 'bg-surface-3 justify-start',
        className,
      )}
    >
      <motion.span layout transition={{ type: 'spring', stiffness: 700, damping: 35 }} className="size-4 rounded-full bg-white shadow-sm" />
    </button>
  )
}
