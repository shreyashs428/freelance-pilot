// Round 3 daily-productivity flows against the in-browser mock API: recurring tasks, undoable
// deletes, saved views, the notification inbox and the calendar.
import { QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MotionConfig } from 'motion/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { Toaster } from 'sonner'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { flushPendingDeletes } from '@/lib/undo'
import { queryClient } from '@/lib/query-client'
import { mockFetch } from '@/mocks/server'
import { useAuthStore } from '@/stores/auth'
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

describe('daily productivity (mock API)', () => {
  beforeAll(() => {
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => mockFetch(String(input), init ?? {}))
    useAuthStore.getState().setAuth('mock-token', { id: 'u1', name: 'Alex Rivera', email: 'demo@freelancepilot.app', hourlyRate: 95, currency: 'USD', timezone: 'UTC', businessName: null, businessAddress: null, taxId: null, paymentInstructions: null, defaultTaxRate: 0, paymentTermsDays: 14, monthlyIncomeGoal: null, createdAt: '2026-01-01T00:00:00Z' })
  })
  afterAll(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('completing a repeating task schedules the next occurrence', async () => {
    const view = mount('/tasks?view=list&recurring=true')
    const box = await screen.findByRole('checkbox', { name: /complete weekly review/i }, { timeout: 4000 })
    fireEvent.click(box)
    await screen.findByText(/the next one is scheduled/i, {}, { timeout: 4000 })
    await waitFor(() => expect(screen.getAllByText('Weekly review: plan next week')).toHaveLength(2), { timeout: 4000 })
    view.unmount()
  }, 12_000)

  it('applies a saved view and deletes a task with undo', async () => {
    const view = mount('/tasks?view=list')
    fireEvent.click(await screen.findByRole('button', { name: /^sales follow-through$/i }, { timeout: 4000 }))
    await waitFor(() => expect(view.router.state.location.search).toContain('tag=sales'))
    await screen.findByText('Send revised SOW to Acme', {}, { timeout: 4000 })
    await waitFor(() => expect(screen.queryByText('Quarterly tax estimate')).not.toBeInTheDocument(), { timeout: 4000 })

    fireEvent.click(screen.getByRole('checkbox', { name: /select send revised sow/i }))
    fireEvent.click(within(screen.getByRole('toolbar', { name: /bulk actions/i })).getByRole('button', { name: /delete/i }))
    await waitFor(() => expect(screen.queryByText('Send revised SOW to Acme')).not.toBeInTheDocument())
    const toastEl = (await screen.findByText(/task deleted/i)).closest('li') as HTMLElement
    fireEvent.click(within(toastEl).getByRole('button', { name: /^undo$/i }))
    await screen.findByText('Send revised SOW to Acme')

    // Delete for real this time: the API call happens once the undo window is flushed.
    fireEvent.click(screen.getByRole('checkbox', { name: /select follow up with nordlicht/i }))
    fireEvent.click(within(screen.getByRole('toolbar', { name: /bulk actions/i })).getByRole('button', { name: /delete/i }))
    await act(async () => flushPendingDeletes())
    const titles = async () => {
      const res = await mockFetch('/api/tasks?tag=sales', { headers: { Authorization: 'Bearer mock-token' } })
      return ((await res.json()) as { title: string }[]).map((t) => t.title)
    }
    await waitFor(async () => expect(await titles()).not.toContain('Follow up with Nordlicht on proposal'), { timeout: 3000 })
    expect(await titles()).toContain('Send revised SOW to Acme')
    view.unmount()
  }, 15_000)

  it('shows unread notifications and marks them all read', async () => {
    const view = mount('/')
    const bell = await screen.findByRole('button', { name: /notifications, \d+ unread/i }, { timeout: 4000 })
    fireEvent.click(bell)
    const panel = await screen.findByRole('dialog', { name: /notifications/i })
    expect(within(panel).getAllByText(/overdue/i).length).toBeGreaterThan(0)
    fireEvent.click(within(panel).getByRole('button', { name: /mark all read/i }))
    await within(panel).findByText(/you’re all caught up/i)
    await waitFor(() => expect(screen.getByRole('button', { name: /^notifications$/i })).toBeInTheDocument())
    view.unmount()
  }, 12_000)

  it('shows the calendar, filters item types and adds a task on a day', async () => {
    const view = mount('/calendar?view=week')
    await screen.findByRole('button', { name: /^task: send revised sow/i }, { timeout: 4000 })
    fireEvent.click(screen.getByRole('button', { name: /^tasks\s*\d+$/i }))
    await waitFor(() => expect(screen.queryByRole('button', { name: /^task: /i })).not.toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: /^tasks\s*\d+$/i }))

    const todayCell = screen.getAllByRole('gridcell').find((c) => c.getAttribute('aria-label')?.startsWith('Today'))!
    fireEvent.click(todayCell)
    const panel = await screen.findByRole('complementary', { name: /agenda for today/i })
    fireEvent.change(within(panel).getByLabelText(/new task title/i), { target: { value: 'Call the accountant' } })
    fireEvent.click(within(panel).getByRole('button', { name: /^add$/i }))
    await within(panel).findByText('Call the accountant', {}, { timeout: 4000 })
    view.unmount()
  }, 12_000)
})
