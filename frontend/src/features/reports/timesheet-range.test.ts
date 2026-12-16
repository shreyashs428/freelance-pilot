import { describe, expect, it } from 'vitest'
import { formatRange, presetRange, toHours } from './timesheet-range'

describe('presetRange', () => {
  const wed = new Date(2026, 2, 11) // Wednesday 11 March 2026

  it('uses Monday-based weeks', () => {
    expect(presetRange('this_week', wed)).toEqual({ from: '2026-03-09', to: '2026-03-15' })
    expect(presetRange('last_week', wed)).toEqual({ from: '2026-03-02', to: '2026-03-08' })
  })

  it('handles months, including the January → December rollover', () => {
    expect(presetRange('this_month', wed)).toEqual({ from: '2026-03-01', to: '2026-03-31' })
    expect(presetRange('last_month', wed)).toEqual({ from: '2026-02-01', to: '2026-02-28' })
    expect(presetRange('last_month', new Date(2026, 0, 15))).toEqual({ from: '2025-12-01', to: '2025-12-31' })
  })

  it('last 30 days includes today', () => {
    expect(presetRange('last_30', wed)).toEqual({ from: '2026-02-10', to: '2026-03-11' })
  })
})

describe('formatRange / toHours', () => {
  it('collapses the shared month and year', () => {
    expect(formatRange('2026-03-09', '2026-03-15')).toMatch(/9.+15, 2026/)
    expect(formatRange('2025-12-29', '2026-01-04')).toContain('2025')
  })

  it('rounds hours to two decimals', () => {
    expect(toHours(90)).toBe('1.5')
    expect(toHours(50)).toBe('0.83')
  })
})
