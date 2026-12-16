import { useLocation } from 'react-router-dom'
import { useUiStore } from '@/stores/ui'
import type { ChatContext } from '@/types'

/** The backend refuses a chat turn whose context.entityId is not a UUID, and a page path over 300 characters. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PAGE_MAX = 300

export function contextFor(pathname: string, taskId: string | null): ChatContext {
  const page = pathname.slice(0, PAGE_MAX)
  // A mistyped or stale link (/prospects/abc, ?task=xyz) must not make every chat turn fail with 400: leave the entity out.
  if (taskId && UUID.test(taskId)) return { page, entityType: 'task', entityId: taskId }
  const m = /^\/(prospects|projects)\/([^/]+)/.exec(pathname)
  if (m && UUID.test(m[2])) return { page, entityType: m[1] === 'prospects' ? 'prospect' : 'project', entityId: m[2] }
  return { page }
}

/** What the user is looking at — sent with each chat turn so the agent can ground its answer. */
export function useCopilotContext(): ChatContext {
  const { pathname } = useLocation()
  const taskId = useUiStore((s) => s.taskId)
  return contextFor(pathname, taskId)
}
