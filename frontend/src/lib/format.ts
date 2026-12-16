import type { ISODate } from '@/types'

const DAY_MS = 86_400_000

const currencyCache = new Map<string, Intl.NumberFormat>()

/** Format money in the user's currency. `compact` → $12.5K. */
export function formatCurrency(value: number | null | undefined, currency = 'USD', opts: { compact?: boolean; cents?: boolean } = {}) {
  const v = Number.isFinite(value) ? (value as number) : 0
  const key = `${currency}|${opts.compact ? 1 : 0}|${opts.cents ? 1 : 0}`
  let fmt = currencyCache.get(key)
  if (!fmt) {
    try {
      fmt = new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency,
        notation: opts.compact ? 'compact' : 'standard',
        maximumFractionDigits: opts.compact ? 1 : opts.cents ? 2 : 0,
        minimumFractionDigits: opts.cents && !opts.compact ? 2 : 0,
      })
    } catch {
      fmt = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
    }
    currencyCache.set(key, fmt)
  }
  return fmt.format(v)
}

export function formatNumber(value: number, maxFractionDigits = 0) {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: maxFractionDigits }).format(value)
}

/** Minutes → "1h 25m", "45m", "2h", "0m". */
export function formatDuration(minutes: number | null | undefined) {
  const total = Math.max(0, Math.round(minutes ?? 0))
  const h = Math.floor(total / 60)
  const m = total % 60
  if (h === 0) return `${m}m`
  if (m === 0) return `${h}h`
  return `${h}h ${m}m`
}

/** Seconds → "1:02:03" / "02:03" for live timers. */
export function formatClock(totalSeconds: number) {
  const s = Math.max(0, Math.floor(totalSeconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const mm = String(m).padStart(2, '0')
  const ss = String(sec).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

/**
 * The device's IANA time zone (e.g. `Asia/Kolkata`), or undefined when the browser can't tell.
 * Sent at sign-up so the server's "today", overdue and week boundaries match what the user sees.
 */
export function browserTimeZone(): string | undefined {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (!tz || tz === 'Etc/Unknown') return undefined
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return tz
  } catch {
    return undefined
  }
}

/** Local calendar date `YYYY-MM-DD`. */
export function toISODate(d: Date) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** Parse `YYYY-MM-DD` as a local date (midnight). */
export function parseISODate(s: ISODate) {
  const [y, m, d] = s.slice(0, 10).split('-').map(Number)
  return new Date(y, (m ?? 1) - 1, d ?? 1)
}

export function startOfDay(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

export function addDays(d: Date, n: number) {
  const out = new Date(d)
  out.setDate(out.getDate() + n)
  return out
}

/** Whole calendar days from `now` to `date` (negative = past). */
export function dayDiff(date: Date, now = new Date()) {
  return Math.round((startOfDay(date).getTime() - startOfDay(now).getTime()) / DAY_MS)
}

export type DueTone = 'overdue' | 'today' | 'soon' | 'later' | 'none'

/** Relative label for a due date: "Today", "Tomorrow", "in 3 days", "Overdue by 2 days". */
export function formatDue(date: ISODate | null | undefined, now = new Date()): { label: string; tone: DueTone } {
  if (!date) return { label: 'No due date', tone: 'none' }
  const diff = dayDiff(parseISODate(date), now)
  if (diff < 0) {
    const n = -diff
    return { label: n === 1 ? 'Overdue by 1 day' : `Overdue by ${n} days`, tone: 'overdue' }
  }
  if (diff === 0) return { label: 'Today', tone: 'today' }
  if (diff === 1) return { label: 'Tomorrow', tone: 'soon' }
  if (diff < 7) return { label: `in ${diff} days`, tone: 'soon' }
  return { label: formatShortDate(date, now), tone: 'later' }
}

/** Relative day for timestamps: "Today", "Yesterday", "in 2 days", "3 days ago". */
export function formatRelativeDay(iso: string, now = new Date()) {
  const diff = dayDiff(new Date(iso), now)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Tomorrow'
  if (diff === -1) return 'Yesterday'
  if (diff > 1) return `in ${diff} days`
  return `${-diff} days ago`
}

/** "just now", "5m ago", "3h ago", "in 2h", "2 days ago", "in 3 days". */
export function formatRelativeTime(iso: string | null | undefined, now = new Date()) {
  if (!iso) return '—'
  const diffMs = new Date(iso).getTime() - now.getTime()
  const abs = Math.abs(diffMs)
  const future = diffMs > 0
  const wrap = (s: string) => (future ? `in ${s}` : `${s} ago`)
  if (abs < 45_000) return 'just now'
  if (abs < 3_600_000) return wrap(`${Math.round(abs / 60_000)}m`)
  if (abs < DAY_MS) return wrap(`${Math.round(abs / 3_600_000)}h`)
  const days = Math.round(abs / DAY_MS)
  if (days < 30) return wrap(days === 1 ? '1 day' : `${days} days`)
  return formatShortDate(iso, now)
}

/** "Dec 18" (adds year when it differs from now). Accepts date or timestamp strings. */
export function formatShortDate(value: string | Date, now = new Date()) {
  const d = typeof value === 'string' ? (value.length === 10 ? parseISODate(value) : new Date(value)) : value
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}),
  })
}

export function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

export function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

export function formatDayHeading(date: ISODate, now = new Date()) {
  const diff = dayDiff(parseISODate(date), now)
  if (diff === 0) return 'Today'
  if (diff === -1) return 'Yesterday'
  return parseISODate(date).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })
}

export function initials(name: string | null | undefined) {
  if (!name) return '?'
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

export function greeting(now = new Date()) {
  const h = now.getHours()
  if (h < 5) return 'Working late'
  if (h < 12) return 'Good morning'
  if (h < 18) return 'Good afternoon'
  return 'Good evening'
}

export function pluralize(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`
}

/** Convert an ISO timestamp to the value of an <input type="datetime-local">. */
export function toLocalInputValue(iso: string | Date) {
  const d = typeof iso === 'string' ? new Date(iso) : iso
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function fromLocalInputValue(v: string) {
  return new Date(v).toISOString()
}

/** Monday of the week containing `d`. */
export function startOfWeek(d: Date) {
  const day = (d.getDay() + 6) % 7
  return startOfDay(addDays(d, -day))
}

/** Milliseconds as "420 ms", "2.4 s" or "14 s". */
export function formatMs(ms: number) {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`
}
