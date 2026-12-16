import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { useAiEnabled } from '@/features/ai/hooks'
import { useStartTimer, useStopTimer } from '@/features/time/hooks'
import { useHotkeys } from '@/hooks/use-hotkeys'
import { qk } from '@/lib/query-keys'
import { useThemeStore } from '@/stores/theme'
import { useUiStore } from '@/stores/ui'
import type { TaskDetail, TimeEntry } from '@/types'
import { openOrStartFocus, useFocusStore } from '@/features/focus/focus-store'

export function GlobalHotkeys() {
  const navigate = useNavigate()
  const ai = useAiEnabled()
  const qc = useQueryClient()
  const start = useStartTimer()
  const stop = useStopTimer()
  const ui = useUiStore.getState

  useHotkeys({
    // The full-screen focus view sits above dialogs and panels: minimise it first so what opens is visible.
    'mod+k': () => {
      useFocusStore.getState().setExpanded(false)
      ui().setPalette(!ui().paletteOpen)
    },
    'mod+j': () => {
      if (!ai) return
      useFocusStore.getState().setExpanded(false)
      ui().toggleCopilot()
    },
    '?': () => ui().setShortcuts(true),
    '/': () => ui().setPalette(true),
    'g d': () => navigate('/'),
    'g t': () => navigate('/tasks'),
    'g a': () => navigate('/calendar'),
    'g p': () => navigate('/prospects'),
    'g l': () => navigate('/pipeline'),
    'g f': () => navigate('/follow-ups'),
    'g j': () => navigate('/projects'),
    'g i': () => navigate('/time'),
    'g k': () => navigate('/knowledge'),
    'g b': () => navigate('/invoices'),
    'g c': () => ai && navigate('/copilot'),
    'g s': () => navigate('/settings'),
    n: () => ui().openCreate('task'),
    'shift+n': () => ui().openCreate('prospect'),
    t: () => useThemeStore.getState().toggle(),
    f: () => {
      const focus = useFocusStore.getState()
      if (focus.session) return focus.setExpanded(!focus.expanded)
      const taskId = ui().taskId
      openOrStartFocus(taskId ? qc.getQueryData<TaskDetail>(qk.task(taskId)) : undefined)
    },
    s: () => {
      const running = qc.getQueryData<TimeEntry | null>(qk.timer)
      if (running) stop.mutate()
      else start.mutate({ billable: true })
    },
  })
  return null
}
