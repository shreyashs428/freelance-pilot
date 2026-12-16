import { cn } from '@/lib/utils'

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={cn('size-7', className)} aria-hidden="true">
      <defs>
        <linearGradient id="fp-logo" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#6366f1" />
          <stop offset="1" stopColor="#a855f7" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill="url(#fp-logo)" />
      <path d="M18 44 L32 16 L46 44 L32 37 Z" fill="#fff" fillOpacity=".95" />
      <circle cx="32" cy="30" r="3.2" fill="#6366f1" />
    </svg>
  )
}

export function Logo({ className, collapsed }: { className?: string; collapsed?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <LogoMark />
      {!collapsed && <span className="text-[15px] font-semibold tracking-tight">FreelancePilot</span>}
    </span>
  )
}
