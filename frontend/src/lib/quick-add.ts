import { addDays, startOfDay, toISODate } from '@/lib/format'
import type { ISODate, TaskPriority } from '@/types'

export interface QuickAddResult {
  title: string
  priority?: TaskPriority
  dueDate?: ISODate
  tags: string[]
}

const PRIORITY_ALIASES: Record<string, TaskPriority> = {
  low: 'low',
  l: 'low',
  p4: 'low',
  medium: 'medium',
  med: 'medium',
  m: 'medium',
  normal: 'medium',
  p3: 'medium',
  high: 'high',
  h: 'high',
  p2: 'high',
  urgent: 'urgent',
  u: 'urgent',
  asap: 'urgent',
  p1: 'urgent',
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

function nextWeekday(now: Date, target: number) {
  const today = startOfDay(now)
  let diff = (target - today.getDay() + 7) % 7
  if (diff === 0) diff = 7
  return addDays(today, diff)
}

/** Resolve an `@when` token to a date. Returns null for unknown tokens. */
export function parseWhen(token: string, now = new Date()): ISODate | null {
  const t = token.toLowerCase()
  const today = startOfDay(now)
  if (t === 'today' || t === 'tod') return toISODate(today)
  if (t === 'tomorrow' || t === 'tmr' || t === 'tom') return toISODate(addDays(today, 1))
  if (t === 'nextweek' || t === 'next-week' || t === 'next_week') return toISODate(nextWeekday(now, 1))
  if (t === 'weekend') return toISODate(nextWeekday(now, 6))
  const rel = /^(?:in|\+)?(\d{1,3})(d|w)$/.exec(t)
  if (rel) return toISODate(addDays(today, Number(rel[1]) * (rel[2] === 'w' ? 7 : 1)))
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) {
    const [y, m, d] = t.split('-').map(Number)
    const date = new Date(y, m - 1, d)
    if (date.getMonth() === m - 1 && date.getDate() === d) return t
    return null
  }
  const idx = WEEKDAYS.findIndex((w) => t.length >= 3 && w.startsWith(t))
  if (idx >= 0) return toISODate(nextWeekday(now, idx))
  return null
}

/**
 * Parse quick-add syntax:
 *   `Send invoice !high @tomorrow #billing` → { title: 'Send invoice', priority: 'high', dueDate: <tomorrow>, tags: ['billing'] }
 * Supports `!low|!med|!high|!urgent|!p1..p4`, `@today|@tomorrow|@fri|@next-week|@3d|@2w|@YYYY-MM-DD`, `#tag`.
 * Unknown tokens are kept in the title.
 */
export function parseQuickAdd(input: string, now = new Date()): QuickAddResult {
  const tags: string[] = []
  let priority: TaskPriority | undefined
  let dueDate: ISODate | undefined
  const words: string[] = []

  for (const word of input.trim().split(/\s+/).filter(Boolean)) {
    if (word.length > 1 && word.startsWith('!')) {
      const p = PRIORITY_ALIASES[word.slice(1).toLowerCase()]
      if (p) {
        priority = p
        continue
      }
      if (/^!+$/.test(word)) {
        priority = word.length >= 3 ? 'urgent' : 'high'
        continue
      }
    }
    if (word.length > 1 && word.startsWith('@')) {
      const d = parseWhen(word.slice(1), now)
      if (d) {
        dueDate = d
        continue
      }
    }
    if (word.length > 1 && word.startsWith('#') && /^#[\p{L}\p{N}_-]+$/u.test(word)) {
      const tag = word.slice(1).toLowerCase()
      if (!tags.includes(tag)) tags.push(tag)
      continue
    }
    words.push(word)
  }

  return {
    title: words.join(' '),
    ...(priority ? { priority } : {}),
    ...(dueDate ? { dueDate } : {}),
    tags,
  }
}
