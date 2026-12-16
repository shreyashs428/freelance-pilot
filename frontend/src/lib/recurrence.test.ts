import { describe, expect, it } from 'vitest'
import { describeRecurrence, isoWeekday, nextAfter, nextOccurrence, normalizeRecurrence, pinRecurrence, presetOf, ruleForPreset, upcomingDates } from './recurrence'

describe('recurrence', () => {
  it('normalises rules and fills the month day from the anchor', () => {
    expect(normalizeRecurrence({ freq: 'weekly', weekdays: [4, 1, 4, 9] }, '2026-12-16')).toEqual({ freq: 'weekly', interval: 1, weekdays: [1, 4], monthDay: null, until: null })
    expect(normalizeRecurrence({ freq: 'monthly' }, '2026-01-31').monthDay).toBe(31)
    expect(normalizeRecurrence({ freq: 'daily', interval: 0, until: 'soon' }, null)).toMatchObject({ interval: 1, until: null })
  })

  it('computes next occurrences like the backend', () => {
    const weekly = normalizeRecurrence({ freq: 'weekly', interval: 2, weekdays: [1, 4] }, null)
    // Wed 2026-12-16 → Thu 17th (same week), then Mon 28th (two weeks on)
    expect(nextOccurrence(weekly, '2026-12-16', '2026-12-01')).toBe('2026-12-17')
    expect(nextOccurrence(weekly, '2026-12-17', '2026-12-01')).toBe('2026-12-28')
    const monthly = normalizeRecurrence({ freq: 'monthly' }, '2026-01-31')
    expect(nextOccurrence(monthly, '2026-01-31', '2026-01-01')).toBe('2026-02-28')
    expect(nextOccurrence(monthly, '2026-02-28', '2026-01-01')).toBe('2026-03-31')
  })

  it('skips missed occurrences and stops at until', () => {
    const daily = normalizeRecurrence({ freq: 'daily' }, null)
    expect(nextOccurrence(daily, '2026-12-01', '2026-12-16')).toBe('2026-12-17')
    expect(nextOccurrence({ ...daily, until: '2026-12-16' }, '2026-12-15', '2026-12-10')).toBe('2026-12-16')
    expect(nextOccurrence({ ...daily, until: '2026-12-16' }, '2026-12-16', '2026-12-10')).toBeNull()
  })

  it('describes and previews rules', () => {
    expect(describeRecurrence(normalizeRecurrence({ freq: 'weekly', interval: 2, weekdays: [1, 4] }, null))).toBe('Every 2 weeks on Mon, Thu')
    expect(describeRecurrence(normalizeRecurrence({ freq: 'monthly', until: '2027-06-30' }, '2026-12-01'))).toBe('Monthly on day 1 until 2027-06-30')
    expect(upcomingDates(normalizeRecurrence({ freq: 'weekly', weekdays: [1, 2, 3, 4, 5] }, null), '2026-12-18', 3)).toEqual(['2026-12-18', '2026-12-21', '2026-12-22'])
    expect(isoWeekday('2026-12-20')).toBe(7)
  })

  it('round-trips presets', () => {
    for (const p of ['daily', 'weekdays', 'weekly', 'biweekly', 'monthly'] as const) expect(presetOf(ruleForPreset(p, '2026-12-16'))).toBe(p)
    expect(presetOf(null)).toBe('none')
    expect(presetOf({ freq: 'daily', interval: 3 })).toBe('custom')
  })
})

describe('pinRecurrence (round 8)', () => {
  it('keeps an undated monthly series on its first day of the month across short months', () => {
    const loose = normalizeRecurrence({ freq: 'monthly' }, null)
    const pinned = pinRecurrence(loose, '2027-01-31')
    expect(pinned.monthDay).toBe(31)
    expect(nextAfter(pinned, nextAfter(pinned, '2027-01-31'))).toBe('2027-03-31')
  })
})

