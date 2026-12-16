import { describe, expect, it } from 'vitest'
import { manualRange } from './manual-range'

describe('manualRange (Round 7)', () => {
  it('logs a same-day session as before', () => {
    const r = manualRange('2026-12-16', '09:00', '10:30')!
    expect(r).toMatchObject({ minutes: 90, overnight: false })
    expect(r.startedAt.getDate()).toBe(16)
    expect(r.endedAt.getDate()).toBe(16)
  })

  it('treats an end time before the start time as a session past midnight instead of refusing it', () => {
    const r = manualRange('2026-12-31', '22:30', '01:15')!
    expect(r).toMatchObject({ minutes: 165, overnight: true })
    expect(r.startedAt.getFullYear()).toBe(2026)
    expect([r.endedAt.getFullYear(), r.endedAt.getMonth(), r.endedAt.getDate(), r.endedAt.getHours(), r.endedAt.getMinutes()]).toEqual([2027, 0, 1, 1, 15])
  })

  it('returns an empty session for equal times and null for incomplete input', () => {
    expect(manualRange('2026-12-16', '09:00', '09:00')).toMatchObject({ minutes: 0, overnight: false })
    expect(manualRange('2026-12-16', '', '10:00')).toBeNull()
    expect(manualRange('', '09:00', '10:00')).toBeNull()
  })
})
