import { Check } from 'lucide-react'
import { motion } from 'motion/react'
import type { MouseEvent } from 'react'
import { cn } from '@/lib/utils'

/** Round "complete" check used on tasks and follow-ups. */
export function CheckCircle({
  checked,
  onChange,
  label,
  className,
  size = 'md',
}: {
  checked: boolean
  onChange: (checked: boolean, e: MouseEvent<HTMLButtonElement>) => void
  label: string
  className?: string
  size?: 'sm' | 'md'
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation()
        onChange(!checked, e)
      }}
      onPointerDown={(e) => e.stopPropagation()}
      className={cn(
        'group/check relative inline-flex shrink-0 items-center justify-center rounded-full border-[1.5px] transition-[background-color,border-color,transform] duration-200 active:scale-90',
        size === 'sm' ? 'size-4' : 'size-[18px]',
        checked ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-border-strong text-transparent hover:border-emerald-500 hover:text-emerald-500/60',
        className,
      )}
    >
      <motion.span initial={false} animate={{ scale: checked ? 1 : 0.6, opacity: checked ? 1 : 0 }} transition={{ type: 'spring', stiffness: 600, damping: 25 }}>
        <Check className={size === 'sm' ? 'size-2.5' : 'size-3'} strokeWidth={3.5} />
      </motion.span>
      <Check
        className={cn('absolute opacity-0 transition-opacity group-hover/check:opacity-100', checked && 'hidden', size === 'sm' ? 'size-2.5' : 'size-3')}
        strokeWidth={3}
        aria-hidden="true"
      />
    </button>
  )
}

export function Checkbox({
  checked,
  indeterminate,
  onChange,
  label,
  className,
}: {
  checked: boolean
  indeterminate?: boolean
  onChange: (checked: boolean) => void
  label: string
  className?: string
}) {
  return (
    <input
      type="checkbox"
      aria-label={label}
      checked={checked}
      ref={(el) => {
        if (el) el.indeterminate = !!indeterminate && !checked
      }}
      onChange={(e) => onChange(e.target.checked)}
      onClick={(e) => e.stopPropagation()}
      className={cn('size-4 shrink-0 cursor-pointer rounded border-border-strong accent-indigo-500', className)}
    />
  )
}
