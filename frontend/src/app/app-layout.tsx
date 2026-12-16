import { useQuery } from '@tanstack/react-query'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState } from 'react'
import { useLocation, useOutlet, useSearchParams } from 'react-router-dom'
import { BurstLayer } from '@/components/burst'
import { CopilotLauncher } from '@/features/copilot/copilot-launcher'
import { CopilotPanel } from '@/features/copilot/copilot-panel'
import { FocusLayer } from '@/features/focus/focus-mode'
import { TaskDrawer } from '@/features/tasks/task-drawer'
import { api } from '@/lib/api'
import { qk } from '@/lib/query-keys'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import { CommandPalette } from './command-palette'
import { GlobalCreateDialogs } from './create-dialogs'
import { GlobalHotkeys } from './global-hotkeys'
import { MobileBottomBar, MobileNavDrawer } from './mobile-nav'
import { RouteAnnouncer } from './route-announcer'
import { ShortcutsDialog } from './shortcuts-dialog'
import { Sidebar } from './sidebar'
import { Topbar } from './topbar'

/** Freeze the outlet for the exiting page so AnimatePresence can animate it out. */
function FrozenOutlet() {
  const outlet = useOutlet()
  const [frozen] = useState(outlet)
  return frozen
}

function useSyncMe() {
  const setUser = useAuthStore((s) => s.setUser)
  const { data } = useQuery({ queryKey: qk.me, queryFn: () => api.auth.me(), staleTime: 5 * 60_000 })
  useEffect(() => {
    if (data) setUser(data)
  }, [data, setUser])
}

/** `?task=<id>` (from notifications, the calendar and copied links) opens the task drawer. */
function TaskDeepLink() {
  const [params, setParams] = useSearchParams()
  const openTask = useUiStore((s) => s.openTask)
  const id = params.get('task')
  useEffect(() => {
    if (!id) return
    openTask(id)
    const next = new URLSearchParams(params)
    next.delete('task')
    setParams(next, { replace: true })
  }, [id, params, setParams, openTask])
  return null
}

/** Top-level path segment + id: page transitions run between pages, not on query-string changes. */
function transitionKey(pathname: string) {
  const parts = pathname.split('/').filter(Boolean)
  if (parts[0] === 'copilot') return '/copilot'
  return '/' + parts.slice(0, 2).join('/')
}

export function AppLayout() {
  const location = useLocation()
  useSyncMe()

  useEffect(() => {
    document.getElementById('main')?.scrollTo?.({ top: 0 })
    window.scrollTo({ top: 0 })
  }, [location.pathname])

  return (
    <div className="flex min-h-dvh w-full">
      <a
        href="#main"
        className="sr-only z-[200] rounded-lg bg-surface px-3 py-2 text-sm font-medium shadow-pop focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        Skip to content
      </a>
      <div className="contents print:hidden">
        <Sidebar />
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="contents print:hidden">
          <Topbar />
        </div>
        <main id="main" className="relative min-w-0 flex-1" tabIndex={-1}>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={transitionKey(location.pathname)}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0, transition: { duration: 0.22, ease: [0.22, 1, 0.36, 1] } }}
              exit={{ opacity: 0, y: -4, transition: { duration: 0.12 } }}
            >
              <FrozenOutlet />
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
      <div className="contents print:hidden">
        <MobileBottomBar />
        <MobileNavDrawer />
        <CopilotLauncher />
        <CopilotPanel />
        <BurstLayer />
      </div>
      <CommandPalette />
      <ShortcutsDialog />
      <TaskDrawer />
      <GlobalCreateDialogs />
      <GlobalHotkeys />
      <FocusLayer />
      <TaskDeepLink />
      <RouteAnnouncer />
    </div>
  )
}
