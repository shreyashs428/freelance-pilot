import { motion } from 'motion/react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
  compact,
}: {
  icon?: ReactNode
  title: string
  description?: ReactNode
  action?: ReactNode
  className?: string
  compact?: boolean
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className={cn('flex flex-col items-center justify-center text-center', compact ? 'gap-2 px-4 py-6' : 'gap-3 px-6 py-12', className)}
    >
      {icon && (
        <div
          className={cn(
            'relative flex items-center justify-center rounded-2xl border border-border bg-surface-2 text-fg-muted [&_svg]:size-5',
            compact ? 'size-10' : 'size-12',
          )}
        >
          <div className="absolute inset-0 rounded-2xl bg-accent/10 blur-xl" aria-hidden="true" />
          <span className="relative">{icon}</span>
        </div>
      )}
      <div className="space-y-1">
        <p className="text-sm font-semibold text-fg">{title}</p>
        {description && <p className="mx-auto max-w-sm text-[13px] text-fg-subtle">{description}</p>}
      </div>
      {action && <div className="mt-1">{action}</div>}
    </motion.div>
  )
}
