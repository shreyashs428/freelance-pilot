import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore } from '@/stores/auth'
import { api, ApiError, buildQuery, configureApi } from './api'

const jsonResponse = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })

const USER = { id: 'u', name: 'A', email: 'a@a.a', hourlyRate: 0, currency: 'USD', timezone: 'UTC', businessName: null, businessAddress: null, taxId: null, paymentInstructions: null, defaultTaxRate: 0, paymentTermsDays: 14, monthlyIncomeGoal: null, createdAt: '' }

describe('api layer', () => {
  const fetchMock = vi.fn<typeof fetch>()
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock)
    fetchMock.mockReset()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    useAuthStore.getState().logout()
  })

  it('builds query strings skipping empty values', () => {
    expect(buildQuery({ q: 'acme', status: undefined, includeDone: false, empty: '' })).toBe('?q=acme&includeDone=false')
    expect(buildQuery({})).toBe('')
  })

  it('attaches the bearer token', async () => {
    useAuthStore.getState().setAuth('tok', { id: 'u', name: 'A', email: 'a@a.a', hourlyRate: 0, currency: 'USD', timezone: 'UTC', businessName: null, businessAddress: null, taxId: null, paymentInstructions: null, defaultTaxRate: 0, paymentTermsDays: 14, monthlyIncomeGoal: null, createdAt: '' })
    fetchMock.mockResolvedValueOnce(jsonResponse([]))
    await api.tasks.list({ q: 'x' })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/tasks?q=x')
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer tok')
  })

  it('signs up in the device time zone, so the server agrees on today and overdue (Round 7)', async () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({ timeZone: 'Asia/Kolkata' } as Intl.ResolvedDateTimeFormatOptions)
    fetchMock.mockResolvedValueOnce(jsonResponse({ accessToken: 't', user: USER }, 201))
    await api.auth.register({ name: 'Asha', email: 'asha@example.com', password: 'password123' })
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ name: 'Asha', email: 'asha@example.com', password: 'password123', timezone: 'Asia/Kolkata' })
    // A browser that can't tell its zone sends none (the server then keeps its default).
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({ timeZone: 'Etc/Unknown' } as Intl.ResolvedDateTimeFormatOptions)
    fetchMock.mockResolvedValueOnce(jsonResponse({ accessToken: 't', user: USER }, 201))
    await api.auth.register({ name: 'B', email: 'b@example.com', password: 'password123' })
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).not.toHaveProperty('timezone')
  })

  it('returns null for empty 200 bodies (running timer)', async () => {
    fetchMock.mockResolvedValueOnce(new Response('', { status: 200 }))
    await expect(api.time.running()).resolves.toBeNull()
  })

  it('calls onUnauthorized on 401 and onAiDisabled on 503 AI_DISABLED', async () => {
    const onUnauthorized = vi.fn()
    const onAiDisabled = vi.fn()
    configureApi({ onUnauthorized, onAiDisabled })
    useAuthStore.getState().setAuth('tok', USER)
    fetchMock.mockResolvedValueOnce(jsonResponse({ statusCode: 401, message: 'Unauthorized' }, 401))
    await expect(api.dashboard()).rejects.toBeInstanceOf(ApiError)
    expect(onUnauthorized).toHaveBeenCalledOnce()

    fetchMock.mockResolvedValueOnce(jsonResponse({ statusCode: 503, message: 'AI is not configured', error: 'AI_DISABLED' }, 503))
    const err = await api.ai.briefing().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect((err as ApiError).isAiDisabled).toBe(true)
    expect(onAiDisabled).toHaveBeenCalledOnce()
  })

  it('does not sign out on a wrong current password (401 WRONG_PASSWORD)', async () => {
    const onUnauthorized = vi.fn()
    configureApi({ onUnauthorized })
    useAuthStore.getState().setAuth('tok', USER)
    fetchMock.mockResolvedValueOnce(jsonResponse({ statusCode: 401, message: 'That is not your current password', error: 'WRONG_PASSWORD' }, 401))
    const err = (await api.auth.changePassword({ currentPassword: 'nope', newPassword: 'longer-password-1' }).catch((e: unknown) => e)) as ApiError
    expect(err.status).toBe(401)
    expect(err.code).toBe('WRONG_PASSWORD')
    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  it('ignores a 401 for a request sent with a token that has since been replaced', async () => {
    const onUnauthorized = vi.fn()
    configureApi({ onUnauthorized })
    useAuthStore.getState().setAuth('old-token', USER)
    let reply!: (r: Response) => void
    fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => (reply = resolve)))
    const pending = api.dashboard().catch((e: unknown) => e)
    // e.g. the password was changed meanwhile and the server issued a fresh token
    useAuthStore.getState().setAuth('new-token', USER)
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce())
    reply(jsonResponse({ statusCode: 401, message: 'Unauthorized' }, 401))
    expect(await pending).toBeInstanceOf(ApiError)
    expect(onUnauthorized).not.toHaveBeenCalled()

    // The current token being refused still ends the session.
    fetchMock.mockResolvedValueOnce(jsonResponse({ statusCode: 401, message: 'Unauthorized' }, 401))
    await api.dashboard().catch(() => undefined)
    expect(onUnauthorized).toHaveBeenCalledOnce()
  })

  it('normalises validation error arrays', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ statusCode: 400, message: ['title should not be empty', 'x'], error: 'Bad Request' }, 400))
    const err = (await api.tasks.create({ title: '' }).catch((e: unknown) => e)) as ApiError
    expect(err.status).toBe(400)
    expect(err.details).toEqual(['title should not be empty', 'x'])
  })

  it('maps network failures to status 0', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const err = (await api.health().catch((e: unknown) => e)) as ApiError
    expect(err.status).toBe(0)
  })
})
