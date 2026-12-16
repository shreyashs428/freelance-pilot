import { motion } from 'motion/react'
import type { ReactNode } from 'react'
import { clamp, cn } from '@/lib/utils'

export interface ProgressRingProps {
  value: number
  size?: number
  stroke?: number
  color?: string
  trackClassName?: string
  className?: string
  children?: ReactNode
  label?: string
}

/** Animated circular progress (0–100). */
export function ProgressRing({ value, size = 48, stroke = 4, color = 'var(--accent)', trackClassName, className, children, label }: ProgressRingProps) {
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const pct = clamp(Number.isFinite(value) ? value : 0, 0, 100)
  return (
    <div
      className={cn('relative inline-flex shrink-0 items-center justify-center', className)}
      style={{ width: size, height: size }}
      role="img"
      aria-label={label ?? `${Math.round(pct)}%`}
    >
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className={cn('stroke-surface-3', trackClassName)} />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          stroke={color}
          strokeDasharray={c}
          initial={{ strokeDashoffset: c }}
          animate={{ strokeDashoffset: c - (pct / 100) * c }}
          transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
        />
      </svg>
      {children && <div className="absolute inset-0 flex items-center justify-center">{children}</div>}
    </div>
  )
}

export function ProgressBar({
  value,
  className,
  barClassName,
  color,
  label,
}: {
  value: number
  className?: string
  barClassName?: string
  color?: string
  label?: string
}) {
  const pct = clamp(Number.isFinite(value) ? value : 0, 0, 100)
  return (
    <div
      className={cn('h-1.5 w-full overflow-hidden rounded-full bg-surface-3', className)}
      role="progressbar"
      aria-valuenow={Math.round(pct)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
    >
      <motion.div
        className={cn('h-full rounded-full bg-accent-gradient', barClassName)}
        style={color ? { background: color } : undefined}
        initial={{ width: 0 }}
        animate={{ width: `${pct}%` }}
        transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
      />
    </div>
  )
}
