// End-to-end-ish smoke test: renders every route against the in-browser mock API
// (the same one used by `npm run dev:mock`) and checks nothing crashes.
import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MotionConfig } from 'motion/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { queryClient } from '@/lib/query-client'
import { mockFetch } from '@/mocks/server'
import { useAuthStore } from '@/stores/auth'
import { auditAccessibleNames, auditHeadings } from '@/test/a11y'
import { routes } from './routes'

const ROUTES: [string, RegExp][] = [
  ['/', /good (morning|afternoon|evening)|working late/i],
  ['/tasks', /^tasks$/i],
  ['/calendar', /^calendar$/i],
  ['/prospects', /^prospects$/i],
  ['/prospects/p1', /maya chen/i],
  ['/pipeline', /^pipeline insights$/i],
  ['/follow-ups', /follow-ups/i],
  ['/projects', /^projects$/i],
  ['/projects/pr1', /lattice dashboard v2/i],
  ['/time', /time/i],
  ['/timesheet', /^timesheet$/i],
  ['/timesheet?range=last_month&billable=billable', /^timesheet$/i],
  ['/invoices', /^invoices$/i],
  ['/invoices/i4', /^INV-\d{4}-0004$/],
  ['/knowledge', /knowledge/i],
  ['/knowledge/d1', /rate card 2026/i],
  ['/copilot', /copilot|how can i help/i],
  ['/settings', /^settings$/i],
  ['/definitely-not-a-page', /drifted off course/i],
]

describe('route smoke test (mock API)', () => {
  const errors: unknown[] = []
  beforeAll(() => {
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => mockFetch(String(input), init ?? {}))
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args)
    })
    useAuthStore.getState().setAuth('mock-token', { id: 'u1', name: 'Alex Rivera', email: 'demo@freelancepilot.app', hourlyRate: 95, currency: 'USD', timezone: 'UTC', businessName: null, businessAddress: null, taxId: null, paymentInstructions: null, defaultTaxRate: 0, paymentTermsDays: 14, monthlyIncomeGoal: null, createdAt: '2026-01-01T00:00:00Z' })
  })
  afterAll(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it.each(ROUTES)('renders %s', async (path, heading) => {
    useAuthStore.getState().setAuth('mock-token', useAuthStore.getState().user!)
    const router = createMemoryRouter(routes, { initialEntries: [path] })
    const view = render(
      <QueryClientProvider client={queryClient}>
        <MotionConfig reducedMotion="always">
          <RouterProvider router={router} />
        </MotionConfig>
      </QueryClientProvider>,
    )
    await waitFor(() => expect(screen.getAllByRole('heading', { level: 1 }).some((h) => heading.test(h.textContent ?? ''))).toBe(true), { timeout: 4000 })
    expect(screen.queryByText('Something went wrong')).not.toBeInTheDocument()
    // Give queries a moment to resolve and re-render with data.
    await new Promise((r) => setTimeout(r, 400))
    expect(screen.queryByText('Something went wrong')).not.toBeInTheDocument()
    // Accessibility audit: every control/graphic is named and the page has a single h1.
    expect(auditAccessibleNames()).toEqual([])
    expect(auditHeadings()).toEqual([])
    view.unmount()
    const reactErrors = errors.filter((e) => !String((e as unknown[])[0]).includes('width(0) and height(0)'))
    expect(reactErrors).toEqual([])
  }, 10_000)

  const mount = (path: string) =>
    render(
      <QueryClientProvider client={queryClient}>
        <MotionConfig reducedMotion="always">
          <RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />
        </MotionConfig>
      </QueryClientProvider>,
    )

  it('signs in with the demo button and lands on the dashboard', async () => {
    useAuthStore.getState().logout()
    queryClient.clear()
    const view = mount('/login?next=%2Fprospects')
    fireEvent.click(await screen.findByRole('button', { name: /try the demo/i }))
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: /^prospects$/i })).toBeInTheDocument(), { timeout: 4000 })
    expect(useAuthStore.getState().token).toBe('mock-token')
    view.unmount()
  }, 10_000)

  it('turns a project’s unbilled time into a draft invoice and locks the entries', async () => {
    const view = mount('/projects/pr1')
    fireEvent.click(await screen.findByRole('button', { name: /^create invoice$/i }, { timeout: 4000 }))
    const dialog = await screen.findByRole('dialog', { name: /new invoice/i })
    // The client is prefilled from the project's prospect and the unbilled time is previewed.
    await waitFor(() => expect((within(dialog).getByLabelText(/^name/i) as HTMLInputElement).value).toBe('Tom Becker'), { timeout: 4000 })
    await within(dialog).findByText(/of \d+ entries/i, {}, { timeout: 4000 })
    fireEvent.click(within(dialog).getByRole('button', { name: /create draft/i }))
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: /^INV-\d{4}-0006$/ })).toBeInTheDocument(), { timeout: 5000 })
    expect(screen.getAllByText(/tracked time/i).length).toBeGreaterThan(0)
    view.unmount()
  }, 15_000)

  it('streams a copilot answer with tool steps and citation chips', async () => {
    const view = mount('/copilot')
    const input = await screen.findByPlaceholderText(/ask anything/i, {}, { timeout: 4000 })
    fireEvent.change(input, { target: { value: 'What did I promise Acme last week?' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(screen.getAllByRole('button', { name: /^source 1:/i }).length).toBeGreaterThan(0), { timeout: 6000 })
    expect(screen.getAllByText(/searched your knowledge base/i)[0]).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('button', { name: /stop generating/i })).not.toBeInTheDocument(), { timeout: 6000 })
    view.unmount()
  }, 15_000)
})
