import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/copilot/chat-store'
import { useFocusStore } from '@/features/focus/focus-store'
import { AUTH_STORAGE_KEY, useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import type { User } from '@/types'
import { api } from './api'
import { queryClient } from './query-client'
import { endSession, installSessionSync } from './session'
import { deferDelete, pendingDeleteCount } from './undo'

const user = (id: string): User => ({ id, name: id, email: `${id}@a.a`, hourlyRate: 0, currency: 'USD', timezone: 'UTC', businessName: null, businessAddress: null, taxId: null, paymentInstructions: null, defaultTaxRate: 0, paymentTermsDays: 14, monthlyIncomeGoal: null, createdAt: '' })

/** Leaves some state that belongs to the signed-in account behind in every client store. */
function dirtyUserState() {
  useChatStore.setState({ conversationId: 'conv-a', messages: [{ id: 'm1', role: 'user', content: 'private question' } as never] })
  useFocusStore.getState().start({ taskId: 't1', title: 'Secret client pitch' })
  useUiStore.getState().openTask('t1')
  useUiStore.getState().openCreate('task')
  queryClient.setQueryData(['tasks'], [{ id: 't1' }])
}

function expectCleared() {
  expect(useChatStore.getState().conversationId).toBeNull()
  expect(useChatStore.getState().messages).toEqual([])
  expect(useFocusStore.getState().session).toBeNull()
  expect(useUiStore.getState().taskId).toBeNull()
  expect(useUiStore.getState().create).toBeNull()
  expect(queryClient.getQueryData(['tasks'])).toBeUndefined()
}

/** What another tab of the same browser writing the auth store looks like to this one. */
function otherTabWrites(token: string | null, u: User | null) {
  const value = JSON.stringify({ state: { token, user: u }, version: 0 })
  localStorage.setItem(AUTH_STORAGE_KEY, value)
  window.dispatchEvent(new StorageEvent('storage', { key: AUTH_STORAGE_KEY, newValue: value, storageArea: localStorage }))
}

describe('session lifecycle', () => {
  const fetchMock = vi.fn<typeof fetch>()
  let uninstall: () => void
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock)
    fetchMock.mockReset()
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }))
    uninstall = installSessionSync()
  })
  afterEach(() => {
    uninstall()
    vi.unstubAllGlobals()
    useAuthStore.getState().logout()
    useFocusStore.getState().stop()
    useChatStore.getState().reset()
  })

  it('sends pending undoable deletes with the old token before signing out', async () => {
    useAuthStore.getState().setAuth('token-a', user('a'))
    deferDelete({ kind: 'task', ids: ['t1'], commit: (ids, { keepalive }) => api.tasks.remove(ids[0], { keepalive }) })
    expect(fetchMock).not.toHaveBeenCalled()

    endSession()

    expect(pendingDeleteCount()).toBe(0)
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce())
    const init = fetchMock.mock.calls[0][1]!
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer token-a')
    expect(init.keepalive).toBe(true)
    expect(useAuthStore.getState().token).toBeNull()
  })

  it('clears the previous account’s copilot chat, focus session and open dialogs on sign-out', () => {
    useAuthStore.getState().setAuth('token-a', user('a'))
    dirtyUserState()
    endSession()
    expectCleared()
  })

  it('clears them too when another account signs in without a sign-out in this tab', () => {
    useAuthStore.getState().setAuth('token-a', user('a'))
    dirtyUserState()
    useAuthStore.getState().setAuth('token-b', user('b'))
    expectCleared()
  })

  it('picks up a new token written by another tab (password change) and keeps the same account’s state', () => {
    useAuthStore.getState().setAuth('token-a', user('a'))
    useChatStore.setState({ conversationId: 'conv-a' })
    otherTabWrites('token-a2', user('a'))
    expect(useAuthStore.getState().token).toBe('token-a2')
    expect(useChatStore.getState().conversationId).toBe('conv-a')
  })

  it('follows a sign-out or account switch in another tab', async () => {
    useAuthStore.getState().setAuth('token-a', user('a'))
    dirtyUserState()
    deferDelete({ kind: 'task', ids: ['t9'], commit: (ids, { keepalive }) => api.tasks.remove(ids[0], { keepalive }) })
    otherTabWrites('token-b', user('b'))
    expect(useAuthStore.getState().token).toBe('token-b')
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce())
    expect((fetchMock.mock.calls[0][1]!.headers as Record<string, string>).Authorization).toBe('Bearer token-a')
    expectCleared()

    otherTabWrites(null, null)
    expect(useAuthStore.getState().token).toBeNull()
  })
})
