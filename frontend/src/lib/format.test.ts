import { describe, expect, it } from 'vitest'
import { formatClock, formatCurrency, formatDue, formatDuration, formatRelativeTime, initials, startOfWeek, toISODate } from './format'

const NOW = new Date(2026, 11, 16, 12, 0, 0)

describe('formatters', () => {
  it('formats durations', () => {
    expect(formatDuration(85)).toBe('1h 25m')
    expect(formatDuration(45)).toBe('45m')
    expect(formatDuration(120)).toBe('2h')
    expect(formatDuration(null)).toBe('0m')
  })

  it('formats live clocks', () => {
    expect(formatClock(125)).toBe('02:05')
    expect(formatClock(3723)).toBe('1:02:03')
  })

  it('formats currency with the user currency', () => {
    expect(formatCurrency(1250, 'USD')).toMatch(/\$1,250/)
    expect(formatCurrency(1250, 'EUR')).toMatch(/€/)
    expect(formatCurrency(null, 'USD')).toMatch(/\$0/)
  })

  it('labels due dates relative to now', () => {
    expect(formatDue('2026-12-16', NOW)).toEqual({ label: 'Today', tone: 'today' })
    expect(formatDue('2026-12-17', NOW)).toEqual({ label: 'Tomorrow', tone: 'soon' })
    expect(formatDue('2026-12-18', NOW).label).toBe('in 2 days')
    expect(formatDue('2026-12-13', NOW)).toEqual({ label: 'Overdue by 3 days', tone: 'overdue' })
    expect(formatDue(null, NOW).tone).toBe('none')
  })

  it('formats relative times', () => {
    expect(formatRelativeTime(new Date(NOW.getTime() - 10_000).toISOString(), NOW)).toBe('just now')
    expect(formatRelativeTime(new Date(NOW.getTime() - 5 * 60_000).toISOString(), NOW)).toBe('5m ago')
    expect(formatRelativeTime(new Date(NOW.getTime() + 2 * 3_600_000).toISOString(), NOW)).toBe('in 2h')
    expect(formatRelativeTime(new Date(NOW.getTime() - 3 * 86_400_000).toISOString(), NOW)).toBe('3 days ago')
  })

  it('computes initials, local ISO dates and Monday week starts', () => {
    expect(initials('Alex Rivera')).toBe('AR')
    expect(toISODate(NOW)).toBe('2026-12-16')
    expect(toISODate(startOfWeek(NOW))).toBe('2026-12-14')
  })
})

describe('formatMs', () => {
  it('uses ms below a second and seconds above', async () => {
    const { formatMs } = await import('./format')
    expect(formatMs(420.4)).toBe('420 ms')
    expect(formatMs(2400)).toBe('2.4 s')
    expect(formatMs(14_200)).toBe('14 s')
  })
})
