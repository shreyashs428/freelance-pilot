import { beforeEach, describe, expect, it } from 'vitest'
import type { User } from '@/types'
import { AUTH_STORAGE_KEY, getToken, useAuthStore } from './auth'

const user: User = { id: 'u1', name: 'Alex', email: 'a@b.co', hourlyRate: 90, currency: 'USD', timezone: 'UTC', businessName: null, businessAddress: null, taxId: null, paymentInstructions: null, defaultTaxRate: 0, paymentTermsDays: 14, monthlyIncomeGoal: null, createdAt: '2026-01-01T00:00:00Z' }

describe('auth store', () => {
  beforeEach(() => useAuthStore.getState().logout())

  it('stores token and user and persists them to localStorage', () => {
    useAuthStore.getState().setAuth('jwt-123', user)
    expect(getToken()).toBe('jwt-123')
    expect(useAuthStore.getState().user?.email).toBe('a@b.co')
    const persisted = JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY) ?? '{}') as { state: { token: string } }
    expect(persisted.state.token).toBe('jwt-123')
  })

  it('updates the user without touching the token', () => {
    useAuthStore.getState().setAuth('jwt-123', user)
    useAuthStore.getState().setUser({ ...user, hourlyRate: 120 })
    expect(getToken()).toBe('jwt-123')
    expect(useAuthStore.getState().user?.hourlyRate).toBe(120)
  })

  it('logout clears everything', () => {
    useAuthStore.getState().setAuth('jwt-123', user)
    useAuthStore.getState().logout()
    expect(getToken()).toBeNull()
    expect(useAuthStore.getState().user).toBeNull()
  })
})
