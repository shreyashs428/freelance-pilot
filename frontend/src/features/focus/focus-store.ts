import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { advance, extend, pause, resume, startSession, type FocusSession } from './focus-machine'

interface FocusState {
  session: FocusSession | null
  /** Full-screen view vs the small floating pill. */
  expanded: boolean
  start: (input: { taskId: string | null; title: string; projectId?: string | null }) => void
  pause: () => void
  resume: () => void
  skip: () => void
  extend: (minutes: number) => void
  stop: () => void
  setExpanded: (expanded: boolean) => void
}

export const useFocusStore = create<FocusState>()(
  persist(
    (set) => ({
      session: null,
      expanded: false,
      start: (input) => set({ session: startSession(input, Date.now()), expanded: true }),
      pause: () => set((s) => (s.session ? { session: pause(s.session, Date.now()) } : s)),
      resume: () => set((s) => (s.session ? { session: resume(s.session, Date.now()) } : s)),
      skip: () => set((s) => (s.session ? { session: advance(s.session, Date.now()) } : s)),
      extend: (minutes) => set((s) => (s.session ? { session: extend(s.session, minutes, Date.now()) } : s)),
      stop: () => set({ session: null, expanded: false }),
      setExpanded: (expanded) => set({ expanded }),
    }),
    { name: 'fp-focus', partialize: (s) => ({ session: s.session }) },
  ),
)
