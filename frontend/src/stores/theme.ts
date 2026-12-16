import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type ThemePreference = 'dark' | 'light' | 'system'

interface ThemeState {
  theme: ThemePreference
  setTheme: (t: ThemePreference) => void
  toggle: () => void
}

export function systemPrefersDark() {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches
}

export function resolveTheme(t: ThemePreference): 'dark' | 'light' {
  if (t === 'system') return systemPrefersDark() ? 'dark' : 'light'
  return t
}

export function applyTheme(t: ThemePreference) {
  if (typeof document === 'undefined') return
  const resolved = resolveTheme(t)
  const root = document.documentElement
  root.classList.toggle('dark', resolved === 'dark')
  root.style.colorScheme = resolved
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', resolved === 'dark' ? '#09090b' : '#ffffff')
}

export const useThemeStore = create<ThemeState>()(
  persist(
    (set, get) => ({
      theme: 'dark',
      setTheme: (theme) => {
        applyTheme(theme)
        set({ theme })
      },
      toggle: () => {
        const next = resolveTheme(get().theme) === 'dark' ? 'light' : 'dark'
        applyTheme(next)
        set({ theme: next })
      },
    }),
    { name: 'fp-theme' },
  ),
)
