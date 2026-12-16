import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { useAiEnabled } from '@/features/ai/hooks'
import { useStartTimer, useStopTimer } from '@/features/time/hooks'
import { useHotkeys } from '@/hooks/use-hotkeys'
import { qk } from '@/lib/query-keys'
import { useThemeStore } from '@/stores/theme'
import { useUiStore } from '@/stores/ui'
import type { TimeEntry } from '@/types'

export function GlobalHotkeys() {
  const navigate = useNavigate()
  const ai = useAiEnabled()
  const qc = useQueryClient()
  const start = useStartTimer()
  const stop = useStopTimer()
  const ui = useUiStore.getState

  useHotkeys({
    'mod+k': () => ui().setPalette(!ui().paletteOpen),
    'mod+j': () => {
      if (ai) ui().toggleCopilot()
    },
    '?': () => ui().setShortcuts(true),
    '/': () => ui().setPalette(true),
    'g d': () => navigate('/'),
    'g t': () => navigate('/tasks'),
    'g p': () => navigate('/prospects'),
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
    s: () => {
      const running = qc.getQueryData<TimeEntry | null>(qk.timer)
      if (running) stop.mutate()
      else start.mutate({ billable: true })
    },
  })
  return null
}
