/**
 * Focus sessions (pomodoro). Pure state transitions over timestamps so the countdown survives
 * reloads and is unit-testable; the store persists a `FocusSession` and the UI derives the rest.
 */

export type FocusPhase = 'focus' | 'break'

export interface FocusSettings {
  focusMinutes: number
  breakMinutes: number
  longBreakMinutes: number
  /** A long break after this many focus rounds. */
  roundsBeforeLongBreak: number
}

export const DEFAULT_FOCUS_SETTINGS: FocusSettings = { focusMinutes: 25, breakMinutes: 5, longBreakMinutes: 15, roundsBeforeLongBreak: 4 }

export interface FocusSession {
  taskId: string | null
  title: string
  projectId: string | null
  phase: FocusPhase
  /** Completed focus rounds. */
  rounds: number
  /** Length of the current phase. */
  durationMs: number
  /** When the current phase (re)started counting; null while paused. */
  startedAt: number | null
  /** Time already spent in this phase before the last pause. */
  elapsedBeforeMs: number
  settings: FocusSettings
}

const MIN = 60_000

export function startSession(input: { taskId: string | null; title: string; projectId?: string | null }, now: number, settings: FocusSettings = DEFAULT_FOCUS_SETTINGS): FocusSession {
  return { taskId: input.taskId, title: input.title, projectId: input.projectId ?? null, phase: 'focus', rounds: 0, durationMs: settings.focusMinutes * MIN, startedAt: now, elapsedBeforeMs: 0, settings }
}

export const isPaused = (s: FocusSession) => s.startedAt === null

export function elapsedMs(s: FocusSession, now: number) {
  return s.elapsedBeforeMs + (s.startedAt === null ? 0 : Math.max(0, now - s.startedAt))
}

export function remainingMs(s: FocusSession, now: number) {
  return Math.max(0, s.durationMs - elapsedMs(s, now))
}

/** 0 → 1 through the current phase. */
export function progress(s: FocusSession, now: number) {
  return s.durationMs ? Math.min(1, elapsedMs(s, now) / s.durationMs) : 1
}

export const isPhaseOver = (s: FocusSession, now: number) => remainingMs(s, now) === 0

/** When the running phase ends (or ended): its start plus what was left of it. Paused phases never end. */
export function phaseEndsAt(s: FocusSession): number {
  return s.startedAt === null ? Infinity : s.startedAt + Math.max(0, s.durationMs - s.elapsedBeforeMs)
}

export function pause(s: FocusSession, now: number): FocusSession {
  return isPaused(s) ? s : { ...s, elapsedBeforeMs: elapsedMs(s, now), startedAt: null }
}

export function resume(s: FocusSession, now: number): FocusSession {
  return isPaused(s) ? { ...s, startedAt: now } : s
}

/** Moves to the next phase (when the timer ends or the user skips). Focus → break counts a round. */
export function advance(s: FocusSession, now: number): FocusSession {
  if (s.phase === 'focus') {
    const rounds = s.rounds + 1
    const long = rounds % s.settings.roundsBeforeLongBreak === 0
    return { ...s, phase: 'break', rounds, durationMs: (long ? s.settings.longBreakMinutes : s.settings.breakMinutes) * MIN, startedAt: now, elapsedBeforeMs: 0 }
  }
  return { ...s, phase: 'focus', durationMs: s.settings.focusMinutes * MIN, startedAt: now, elapsedBeforeMs: 0 }
}

/** Adds (or removes) whole minutes to the current phase, never below one minute left. */
export function extend(s: FocusSession, minutes: number, now: number): FocusSession {
  const durationMs = Math.max(elapsedMs(s, now) + MIN, s.durationMs + minutes * MIN)
  return { ...s, durationMs }
}
