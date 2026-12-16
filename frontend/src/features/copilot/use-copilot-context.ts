import { useLocation } from 'react-router-dom'
import { useUiStore } from '@/stores/ui'
import type { ChatContext } from '@/types'

export function contextFor(pathname: string, taskId: string | null): ChatContext {
  if (taskId) return { page: pathname, entityType: 'task', entityId: taskId }
  const m = /^\/(prospects|projects)\/([^/]+)/.exec(pathname)
  if (m) return { page: pathname, entityType: m[1] === 'prospects' ? 'prospect' : 'project', entityId: m[2] }
  return { page: pathname }
}

/** What the user is looking at — sent with each chat turn so the agent can ground its answer. */
export function useCopilotContext(): ChatContext {
  const { pathname } = useLocation()
  const taskId = useUiStore((s) => s.taskId)
  return contextFor(pathname, taskId)
}
