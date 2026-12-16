import { describe, expect, it } from 'vitest'
import type { CalendarItem } from '@/types'
import { addMonths, groupByDate, moveItem, rangeTitle, shiftAnchor, visibleDays, visibleRange } from './calendar-math'

const item = (id: string, date: string, extra: Partial<CalendarItem> = {}): CalendarItem => ({
  id, type: 'task', entityId: id, title: id, date, time: null, done: false, overdue: false, subtitle: null, priority: null, color: null, amount: null, recurrence: null, movable: true, href: '/', ...extra,
})

describe('calendar math', () => {
  it('builds Monday-first month grids of whole weeks', () => {
    const days = visibleDays('month', '2026-12-16')
    expect(days[0]).toBe('2026-11-30')
    expect(days[days.length - 1]).toBe('2027-01-03')
    expect(days.length % 7).toBe(0)
    // February 2027 starts on a Monday and ends on a Sunday: exactly four weeks
    expect(visibleDays('month', '2027-02-10')).toHaveLength(28)
  })

  it('handles weeks, ranges and navigation', () => {
    expect(visibleRange('week', '2026-12-20')).toEqual({ from: '2026-12-14', to: '2026-12-20' })
    expect(shiftAnchor('week', '2026-12-16', 1)).toBe('2026-12-23')
    expect(shiftAnchor('month', '2026-12-31', 1)).toBe('2027-01-01')
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28')
    expect(rangeTitle('month', '2026-12-16', 'en-US')).toBe('December 2026')
    expect(rangeTitle('week', '2026-12-30', 'en-US')).toBe('Dec 28 – Jan 3, 2027')
  })

  it('groups and moves items', () => {
    const items = [item('a', '2026-12-16'), item('b', '2026-12-17'), item('c', '2026-12-16')]
    expect(groupByDate(items).get('2026-12-16')?.map((i) => i.id)).toEqual(['a', 'c'])
    const moved = moveItem(items, 'b', '2026-12-10', '2026-12-16')
    expect(moved[0]).toMatchObject({ id: 'b', date: '2026-12-10', overdue: true })
  })
})
