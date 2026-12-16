import { describe, expect, it } from 'vitest'
import { advance, extend, isPhaseOver, pause, progress, remainingMs, resume, startSession } from './focus-machine'

const MIN = 60_000
const T0 = 1_000_000

describe('focus machine', () => {
  it('counts down and survives pause/resume', () => {
    let s = startSession({ taskId: 't1', title: 'Write SOW' }, T0)
    expect(remainingMs(s, T0 + 5 * MIN)).toBe(20 * MIN)
    s = pause(s, T0 + 5 * MIN)
    expect(remainingMs(s, T0 + 60 * MIN)).toBe(20 * MIN)
    s = resume(s, T0 + 60 * MIN)
    expect(remainingMs(s, T0 + 70 * MIN)).toBe(10 * MIN)
    expect(progress(s, T0 + 70 * MIN)).toBeCloseTo(0.6)
    expect(isPhaseOver(s, T0 + 80 * MIN)).toBe(true)
  })

  it('alternates focus and breaks with a long break every 4 rounds', () => {
    let s = startSession({ taskId: null, title: 'Deep work' }, T0)
    const phases: string[] = []
    for (let i = 0; i < 8; i++) {
      s = advance(s, T0)
      phases.push(`${s.phase}:${s.durationMs / MIN}`)
    }
    expect(phases).toEqual(['break:5', 'focus:25', 'break:5', 'focus:25', 'break:5', 'focus:25', 'break:15', 'focus:25'])
    expect(s.rounds).toBe(4)
  })

  it('extends a phase but never below a minute left', () => {
    const s = startSession({ taskId: null, title: 'x' }, T0)
    expect(remainingMs(extend(s, 5, T0), T0)).toBe(30 * MIN)
    expect(remainingMs(extend(s, -60, T0 + 24.5 * MIN), T0 + 24.5 * MIN)).toBe(MIN)
  })
})
