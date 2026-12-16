import { create } from 'zustand'
import type { ID, ProspectStage, TaskStatus } from '@/types'

export type CreateKind = 'task' | 'prospect' | 'project' | 'doc' | 'invoice'

export interface CreateDefaults {
  status?: TaskStatus
  stage?: ProspectStage
  projectId?: ID
  prospectId?: ID
  title?: string
  dueDate?: string
}

interface Burst {
  id: number
  x: number
  y: number
}

interface UiState {
  paletteOpen: boolean
  shortcutsOpen: boolean
  copilotOpen: boolean
  mobileNavOpen: boolean
  sidebarCollapsed: boolean
  taskId: ID | null
  create: { kind: CreateKind; defaults?: CreateDefaults } | null
  bursts: Burst[]
  setPalette: (open: boolean) => void
  setShortcuts: (open: boolean) => void
  setCopilot: (open: boolean) => void
  toggleCopilot: () => void
  setMobileNav: (open: boolean) => void
  toggleSidebar: () => void
  openTask: (id: ID) => void
  closeTask: () => void
  openCreate: (kind: CreateKind, defaults?: CreateDefaults) => void
  closeCreate: () => void
  celebrate: (x?: number, y?: number) => void
  clearBurst: (id: number) => void
}

let burstId = 0

export const useUiStore = create<UiState>()((set) => ({
  paletteOpen: false,
  shortcutsOpen: false,
  copilotOpen: false,
  mobileNavOpen: false,
  sidebarCollapsed: typeof localStorage !== 'undefined' && localStorage.getItem('fp-sidebar') === '1',
  taskId: null,
  create: null,
  bursts: [],
  setPalette: (paletteOpen) => set({ paletteOpen }),
  setShortcuts: (shortcutsOpen) => set({ shortcutsOpen }),
  setCopilot: (copilotOpen) => set({ copilotOpen }),
  toggleCopilot: () => set((s) => ({ copilotOpen: !s.copilotOpen })),
  setMobileNav: (mobileNavOpen) => set({ mobileNavOpen }),
  toggleSidebar: () =>
    set((s) => {
      const next = !s.sidebarCollapsed
      try {
        localStorage.setItem('fp-sidebar', next ? '1' : '0')
      } catch {
        /* ignore */
      }
      return { sidebarCollapsed: next }
    }),
  openTask: (taskId) => set({ taskId }),
  closeTask: () => set({ taskId: null }),
  openCreate: (kind, defaults) => set({ create: { kind, defaults } }),
  closeCreate: () => set({ create: null }),
  celebrate: (x, y) =>
    set((s) => ({
      bursts: [
        ...s.bursts,
        {
          id: ++burstId,
          x: x ?? (typeof window !== 'undefined' ? window.innerWidth / 2 : 0),
          y: y ?? (typeof window !== 'undefined' ? window.innerHeight / 2 : 0),
        },
      ],
    })),
  clearBurst: (id) => set((s) => ({ bursts: s.bursts.filter((b) => b.id !== id) })),
}))
