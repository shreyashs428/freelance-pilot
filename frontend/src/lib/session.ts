import { useChatStore } from '@/features/copilot/chat-store'
import { useFocusStore } from '@/features/focus/focus-store'
import { queryClient } from '@/lib/query-client'
import { flushPendingDeletes } from '@/lib/undo'
import { AUTH_STORAGE_KEY, useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'

/**
 * Client state that belongs to the signed-in account: cached queries, the copilot conversation,
 * a running focus session (persisted per browser) and an open task drawer or create dialog.
 * None of it may survive into the next account that signs in on the same tab.
 */
export function clearUserScopedState() {
  useChatStore.getState().reset()
  useFocusStore.getState().stop()
  useUiStore.getState().closeTask()
  useUiStore.getState().closeCreate()
  queryClient.clear()
}

/**
 * Signs out of this tab. Undoable deletes still waiting for their undo window are sent first,
 * while the token they were made with is still current (otherwise they would fail without a token,
 * or worse, run as the next account to sign in).
 */
export function endSession() {
  flushPendingDeletes(true)
  useAuthStore.getState().logout()
  clearUserScopedState()
}

let uninstall: (() => void) | null = null

/**
 * Keeps this tab in step with the others of the same browser:
 * - another tab's sign-in, sign-out or new token (password change, "sign out other devices") is
 *   picked up from localStorage, so this tab never keeps using a token the server has revoked;
 * - whenever the signed-in account changes, the previous account's client state is cleared.
 * Idempotent; returns a function that removes the listeners (for tests).
 */
export function installSessionSync(): () => void {
  if (uninstall) return uninstall
  const onStorage = (e: StorageEvent) => {
    if (e.storageArea !== localStorage || (e.key !== AUTH_STORAGE_KEY && e.key !== null)) return
    const currentId = useAuthStore.getState().user?.id ?? null
    let nextId: string | null = null
    try {
      const raw = localStorage.getItem(AUTH_STORAGE_KEY)
      const parsed = raw ? (JSON.parse(raw) as { state?: { token?: string | null; user?: { id?: string } | null } }) : null
      nextId = parsed?.state?.token ? (parsed.state.user?.id ?? null) : null
    } catch {
      nextId = null
    }
    if (nextId !== currentId) flushPendingDeletes(true)
    if (nextId === null) useAuthStore.getState().logout()
    else void useAuthStore.persist.rehydrate()
  }
  const unsubscribe = useAuthStore.subscribe((state, prev) => {
    const prevId = prev.token ? (prev.user?.id ?? null) : null
    const nextId = state.token ? (state.user?.id ?? null) : null
    if (prevId && prevId !== nextId) clearUserScopedState()
  })
  window.addEventListener('storage', onStorage)
  uninstall = () => {
    window.removeEventListener('storage', onStorage)
    unsubscribe()
    uninstall = null
  }
  return uninstall
}
