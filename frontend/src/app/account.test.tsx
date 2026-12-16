// Round 5 account & finish flows against the in-browser mock API: password change, data export,
// account deletion, the income goal, the getting-started checklist and the timesheet report.
import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MotionConfig } from 'motion/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { Toaster } from 'sonner'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { goalSegments } from '@/features/dashboard/income-goal'
import { parseGoal } from '@/features/settings/goal'
import { queryClient } from '@/lib/query-client'
import { mockFetch } from '@/mocks/server'
import { qk } from '@/lib/query-keys'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import type { IncomeGoal, Onboarding, User } from '@/types'
import { routes } from './routes'

function mount(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MotionConfig reducedMotion="always">
        <RouterProvider router={router} />
        <Toaster />
      </MotionConfig>
    </QueryClientProvider>,
  )
  return { ...view, router }
}

const call = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
  const res = await mockFetch(`/api${path}`, { method, headers: { Authorization: 'Bearer mock-token', 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  return (await res.json()) as T
}

/** A fresh, non-demo account so the destructive controls are enabled. */
async function signUp() {
  const res = await call<{ accessToken: string; user: User }>('POST', '/auth/register', { name: 'Sam Lee', email: 'sam@example.com', password: 'password123' })
  useAuthStore.getState().setAuth(res.accessToken, res.user)
  queryClient.clear()
}

describe('account, goal, onboarding and timesheet (mock API)', () => {
  const downloads: string[] = []
  beforeAll(() => {
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => mockFetch(String(input), init ?? {}))
  })
  beforeEach(async () => {
    downloads.length = 0
    // restoreMocks is on in vitest config, so spies are (re)installed per test.
    URL.createObjectURL = vi.fn(() => 'blob:mock')
    URL.revokeObjectURL = vi.fn()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download)
    })
    await signUp()
  })
  afterAll(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('changes the password, rejecting a wrong current password first', async () => {
    const view = mount('/settings')
    const form = await screen.findByRole('form', { name: /change password/i }, { timeout: 4000 })
    const q = within(form)
    fireEvent.change(q.getByLabelText(/^current password/i), { target: { value: 'nope-nope' } })
    fireEvent.change(q.getByLabelText(/^new password/i), { target: { value: 'Sturdy-Pass-2026' } })
    fireEvent.change(q.getByLabelText(/^confirm new password/i), { target: { value: 'Sturdy-Pass-2027' } })
    expect(q.getByText(/strength:/i)).toHaveTextContent(/strong/i)
    fireEvent.click(q.getByRole('button', { name: /update password/i }))
    expect(await q.findByText(/passwords do not match/i)).toBeInTheDocument()

    fireEvent.change(q.getByLabelText(/^confirm new password/i), { target: { value: 'Sturdy-Pass-2026' } })
    fireEvent.click(q.getByRole('button', { name: /update password/i }))
    expect(await q.findByText(/not your current password/i, {}, { timeout: 3000 })).toBeInTheDocument()

    fireEvent.change(q.getByLabelText(/^current password/i), { target: { value: 'password123' } })
    fireEvent.click(q.getByRole('button', { name: /update password/i }))
    await screen.findByText(/password changed/i, {}, { timeout: 3000 })
    await waitFor(() => expect(q.getByLabelText(/^current password/i)).toHaveValue(''))
    view.unmount()
  }, 15_000)

  it('exports all data as JSON and deletes the account behind a typed confirmation', async () => {
    const view = mount('/settings')
    fireEvent.click(await screen.findByRole('button', { name: /export all data/i }, { timeout: 4000 }))
    await waitFor(() => expect(downloads.some((d) => /^freelancepilot-export-\d{4}-\d{2}-\d{2}\.json$/.test(d))).toBe(true), { timeout: 3000 })

    fireEvent.click(screen.getByRole('button', { name: /delete account/i }))
    const dialog = await screen.findByRole('dialog', { name: /delete your account/i })
    const d = within(dialog)
    const confirm = d.getByRole('button', { name: /delete forever/i })
    expect(confirm).toBeDisabled()
    fireEvent.change(d.getByLabelText(/type delete/i), { target: { value: 'DELETE' } })
    fireEvent.change(d.getByLabelText(/^password/i), { target: { value: 'password123' } })
    expect(confirm).toBeEnabled()
    fireEvent.click(confirm)
    await waitFor(() => expect(view.router.state.location.pathname).toBe('/login'), { timeout: 3000 })
    expect(useAuthStore.getState().token).toBeNull()
    view.unmount()
  }, 15_000)

  it('saves an income goal and shows it on the dashboard', async () => {
    await call('PATCH', '/auth/me', { monthlyIncomeGoal: null })
    useAuthStore.getState().setUser({ ...useAuthStore.getState().user!, monthlyIncomeGoal: null })
    const view = mount('/settings#goal')
    const input = await screen.findByLabelText(/goal per month/i, {}, { timeout: 4000 })
    await waitFor(() => expect(input).toHaveFocus())
    fireEvent.change(input, { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: /save goal/i }))
    expect(await screen.findByText(/at least 1/i)).toBeInTheDocument()
    fireEvent.change(input, { target: { value: '15,000' } })
    fireEvent.click(screen.getByRole('button', { name: /save goal/i }))
    await screen.findByText(/income goal saved/i, {}, { timeout: 3000 })
    expect(useAuthStore.getState().user?.monthlyIncomeGoal).toBe(15000)
    view.unmount()

    const dash = mount('/')
    const card = (await screen.findByText(/^monthly income goal$/i, {}, { timeout: 4000 })).closest('div.rounded-2xl, section, div') as HTMLElement
    expect(card).toBeTruthy()
    await screen.findByText(/of \$15,000(\.00)? in /i, {}, { timeout: 4000 })
    expect(screen.getByRole('img', { name: /% of goal collected/i })).toBeInTheDocument()
    dash.unmount()
  }, 15_000)

  it('shows the getting-started checklist, opens a create dialog from it and can hide it', async () => {
    // Pretend this is a brand-new account: seed the cache with an open checklist.
    const steps = (['profile', 'prospect', 'project', 'task', 'time', 'invoice', 'knowledge', 'goal'] as const).map((id, i) => ({ id, title: `Step ${id}`, description: `Do ${id}`, done: i === 0, href: id === 'goal' ? '/settings#goal' : `/${id}` }))
    queryClient.setQueryData(qk.onboarding, { steps, completed: 1, total: 8, progress: 13, allDone: false, dismissed: false } satisfies Onboarding)
    const view = mount('/')
    const section = await screen.findByRole('region', { name: /getting started/i }, { timeout: 4000 })
    const q = within(section)
    expect(q.getAllByRole("listitem")).toHaveLength(8)
    expect(q.getByRole('button', { name: /step profile \(done\)/i })).toBeDisabled()
    fireEvent.click(q.getByRole('button', { name: /step prospect \(to do\)/i }))
    await waitFor(() => expect(useUiStore.getState().create?.kind).toBe('prospect'))
    useUiStore.getState().closeCreate?.()

    fireEvent.click(q.getByRole('button', { name: /hide getting-started checklist/i }))
    await waitFor(() => expect(screen.queryByRole('region', { name: /getting started/i })).not.toBeInTheDocument(), { timeout: 3000 })
    expect((await call<Onboarding>('GET', '/onboarding')).dismissed).toBe(true)
    view.unmount()

    const settings = mount('/settings')
    const toggle = await screen.findByRole('switch', { name: /show getting-started checklist/i }, { timeout: 4000 })
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(toggle)
    await waitFor(async () => expect((await call<Onboarding>('GET', '/onboarding')).dismissed).toBe(false), { timeout: 3000 })
    settings.unmount()
  }, 15_000)

  it('builds a timesheet with filters in the URL and downloads it as CSV', async () => {
    const view = mount('/timesheet?range=last_30')
    await screen.findByRole('heading', { level: 1, name: /^timesheet$/i }, { timeout: 4000 })
    const table = await screen.findByRole('table', {}, { timeout: 4000 })
    expect(within(table).getByRole('rowheader', { name: /^total$/i })).toBeInTheDocument()
    expect(screen.getAllByText(/^hours$/i).length).toBeGreaterThan(0)

    fireEvent.change(screen.getByLabelText(/^billable$/i), { target: { value: 'non_billable' } })
    await waitFor(() => expect(view.router.state.location.search).toContain('billable=non_billable'))
    fireEvent.change(screen.getByLabelText(/^period$/i), { target: { value: 'custom' } })
    await waitFor(() => expect(view.router.state.location.search).toMatch(/range=custom.*from=\d{4}-\d{2}-\d{2}/))
    fireEvent.change(screen.getByLabelText(/^billable$/i), { target: { value: 'all' } })
    await waitFor(() => expect(view.router.state.location.search).not.toContain('billable='))

    const download = await screen.findByRole('button', { name: /download csv/i })
    await waitFor(() => expect(download).toBeEnabled(), { timeout: 4000 })
    fireEvent.click(download)
    await waitFor(() => expect(downloads.some((d) => /^timesheet-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.csv$/.test(d))).toBe(true), { timeout: 3000 })
    view.unmount()
  }, 15_000)
})

describe('goal helpers', () => {
  it('parseGoal accepts blanks and grouped numbers, rejects nonsense', () => {
    expect(parseGoal('')).toEqual({ ok: true, value: null })
    expect(parseGoal(' 12,500.456 ')).toEqual({ ok: true, value: 12500.46 })
    expect(parseGoal('abc').ok).toBe(false)
    expect(parseGoal('0').ok).toBe(false)
  })

  it('goalSegments rescales when the projection overshoots the target', () => {
    const base: IncomeGoal = { month: '2026-03', target: 10000, collected: 4000, invoicedDue: 3000, pipelineWeighted: 1000, projected: 8000, progress: 40, expectedProgress: 50, remaining: 6000, daysLeft: 15, neededPerDay: 400, status: 'behind' }
    const a = goalSegments(base)
    expect(a.segments.map((s) => s.width)).toEqual([40, 30, 10])
    expect(a.targetAt).toBe(100)
    expect(a.paceAt).toBe(50)
    const b = goalSegments({ ...base, collected: 12000, projected: 16000, status: 'reached' })
    expect(b.segments[0].width).toBe(75)
    expect(b.targetAt).toBe(62.5)
  })
})
