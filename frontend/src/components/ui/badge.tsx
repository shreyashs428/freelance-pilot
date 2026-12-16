import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info'

const tones: Record<BadgeTone, string> = {
  neutral: 'bg-zinc-500/10 text-fg-muted ring-zinc-500/20',
  accent: 'bg-accent-soft text-accent ring-accent/25',
  success: 'bg-emerald-500/12 text-emerald-700 ring-emerald-500/25 dark:text-emerald-300',
  warning: 'bg-amber-500/12 text-amber-700 ring-amber-500/25 dark:text-amber-300',
  danger: 'bg-rose-500/12 text-rose-700 ring-rose-500/25 dark:text-rose-300',
  info: 'bg-sky-500/12 text-sky-700 ring-sky-500/25 dark:text-sky-300',
}

export interface BadgeProps extends ComponentProps<'span'> {
  tone?: BadgeTone
  dot?: string
  size?: 'sm' | 'md'
}

export function Badge({ tone = 'neutral', dot, size = 'sm', className, children, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex max-w-full items-center gap-1.5 whitespace-nowrap rounded-full font-medium ring-1 ring-inset',
        size === 'sm' ? 'h-5 px-2 text-[11px]' : 'h-6 px-2.5 text-xs',
        tones[tone],
        className,
      )}
      {...props}
    >
      {dot && <span className={cn('size-1.5 shrink-0 rounded-full', dot)} aria-hidden="true" />}
      <span className="truncate">{children}</span>
    </span>
  )
}

export function Tag({ children, className }: { children: string; className?: string }) {
  return (
    <span className={cn('inline-flex h-5 items-center rounded-md bg-surface-2 px-1.5 text-[11px] font-medium text-fg-muted', className)}>
      #{children}
    </span>
  )
}
