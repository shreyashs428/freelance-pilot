// Round 4 CRM flows against the in-browser mock API (pipeline insights, stale deals, CSV import,
// duplicates/merge, templates) plus the pure helpers behind them.
import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MotionConfig } from 'motion/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { Toaster } from 'sonner'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { routes } from '@/app/routes'
import { queryClient } from '@/lib/query-client'
import { mockFetch } from '@/mocks/server'
import { useAuthStore } from '@/stores/auth'
import type { ForecastMonth, FunnelStep, Prospect, StageVelocity } from '@/types'
import { biggestDrop, bottleneck, forecastRows, funnelWidths, pct } from './pipeline/pipeline-math'
import { mergeConflicts } from './prospects/merge-utils'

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

describe('pipeline math', () => {
  const step = (stage: FunnelStep['stage'], reached: number, conversion: number | null): FunnelStep => ({ stage, reached, value: 0, current: 0, conversion })

  it('formats fractions as percentages', () => {
    expect(pct(45.6)).toBe('46%')
    expect(pct(null)).toBe('—')
    expect(pct(100 / 3, 1)).toBe('33.3%')
  })

  it('finds the funnel step with the biggest drop and keeps bars readable', () => {
    const steps = [step('lead', 10, null), step('contacted', 8, 80), step('qualified', 2, 25), step('proposal', 0, 0)]
    expect(biggestDrop(steps)?.stage).toBe('proposal')
    expect(biggestDrop(steps.slice(0, 3))?.stage).toBe('qualified')
    expect(funnelWidths(steps)).toEqual([100, 80, 20, 0])
    expect(funnelWidths([step('lead', 100, null), step('won', 1, 1)])[1]).toBe(8)
  })

  it('picks the slowest stage that has data as the bottleneck', () => {
    const v = (stage: StageVelocity['stage'], avgDays: number | null, samples: number, openAvgDays: number | null = null, openDeals = 0): StageVelocity => ({ stage, avgDays, medianDays: avgDays, samples, openDeals, openAvgDays })
    expect(bottleneck([v('lead', 5, 3), v('proposal', 20, 2), v('negotiation', 4, 1, 31, 1)])?.stage).toBe('negotiation')
    expect(bottleneck([v('lead', null, 0)])).toBeNull()
  })

  it('stacks forecast months as won + weighted + upside', () => {
    const m: ForecastMonth = { month: '2027-01', won: 1000, weighted: 2500.4, bestCase: 6000, deals: 2, overdueDeals: 1 }
    expect(forecastRows([m])[0]).toMatchObject({ won: 1000, weighted: 2500, upside: 3500, deals: 2, overdueDeals: 1 })
  })

  it('lists only fields where both records disagree', () => {
    const base = { name: 'Maya Chen', company: 'Acme', email: 'maya@acme.com', phone: null, website: null, source: 'referral', stage: 'lead', value: 0, probability: 10, expectedCloseDate: null, lostReason: null } as unknown as Prospect
    const other = { ...base, company: 'Acme Corporation', email: 'MAYA@acme.com', phone: '+1 555', value: 5000 } as Prospect
    expect(mergeConflicts(base, other)).toEqual(['company'])
  })
})

describe('CRM flows (mock API)', () => {
  beforeAll(() => {
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => mockFetch(String(input), init ?? {}))
    useAuthStore.getState().setAuth('mock-token', { id: 'u1', name: 'Alex Rivera', email: 'demo@freelancepilot.app', hourlyRate: 95, currency: 'USD', timezone: 'UTC', businessName: null, businessAddress: null, taxId: null, paymentInstructions: null, defaultTaxRate: 0, paymentTermsDays: 14, monthlyIncomeGoal: null, createdAt: '2026-01-01T00:00:00Z' })
  })
  afterAll(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('shows pipeline insights with the funnel, forecast and going-cold deals', async () => {
    const view = mount('/pipeline')
    await screen.findByRole('heading', { level: 1, name: /pipeline insights/i }, { timeout: 4000 })
    expect(await screen.findByRole('list', { name: /conversion funnel/i }, { timeout: 4000 })).toBeInTheDocument()
    expect(screen.getByText(/open pipeline/i)).toBeInTheDocument()
    expect(screen.getByRole('img', { name: /revenue forecast/i })).toBeInTheDocument()
    // Jonas Weber's close date passed in the fixtures
    const cold = screen.getByText('Jonas Weber').closest('a') as HTMLElement
    expect(within(cold).getByText(/close date passed/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: /12 mo/i }))
    await waitFor(() => expect(view.router.state.location.search).toContain('months=12'))
    view.unmount()
  }, 12_000)

  it('filters the pipeline to deals going cold through the URL', async () => {
    const view = mount('/prospects?view=table')
    await screen.findByText('Grace Kim', {}, { timeout: 4000 })
    fireEvent.click(screen.getByRole('button', { name: /going cold/i }))
    await waitFor(() => expect(view.router.state.location.search).toContain('stale=true'))
    await waitFor(() => expect(screen.queryByText('Grace Kim')).not.toBeInTheDocument(), { timeout: 4000 })
    expect(await screen.findByText('Jonas Weber', {}, { timeout: 4000 })).toBeInTheDocument()
    view.unmount()
  }, 12_000)

  it('imports prospects from pasted CSV through the three-step wizard', async () => {
    const view = mount('/prospects?view=table')
    await screen.findByText('Grace Kim', {}, { timeout: 4000 })
    fireEvent.click(screen.getByRole('button', { name: /import or export/i }))
    fireEvent.click(await screen.findByRole('menuitem', { name: /import from csv/i }))
    const dialog = await screen.findByRole('dialog', { name: /import prospects/i })
    fireEvent.click(within(dialog).getByRole('tab', { name: /paste/i }))
    fireEvent.change(within(dialog).getByLabelText(/csv text/i), {
      target: { value: 'Full name,Company,Email,Deal value\nAda Byron,Engines Ltd,ada@engines.io,"$4,500"\nGrace Kim,Northwind,grace@northwind.com,9500\n,Nobody Inc,,\n' },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: /^continue$/i }))
    // Step 2: columns were matched automatically
    const name = await within(dialog).findByRole('combobox', { name: /^name/i }, { timeout: 4000 })
    expect((name as HTMLSelectElement).value).toBe('Full name')
    fireEvent.click(within(dialog).getByRole('button', { name: /review rows/i }))
    // Step 3: one new, one duplicate (same email), one invalid
    await within(dialog).findByText(/already in your crm/i, {}, { timeout: 4000 })
    expect(dialog.querySelector('[data-count="new"]')?.textContent).toContain('1')
    expect(dialog.querySelector('[data-count="duplicate"]')?.textContent).toContain('1')
    expect(dialog.querySelector('[data-count="invalid"]')?.textContent).toContain('1')
    fireEvent.click(within(dialog).getByRole('button', { name: /import 1 prospect$/i }))
    expect(await within(dialog).findByTestId('import-result', {}, { timeout: 4000 })).toHaveTextContent('1 prospect added · 1 skipped · 1 with errors')
    fireEvent.click(within(dialog).getByRole('button', { name: /^done$/i }))
    await screen.findByText('Ada Byron', {}, { timeout: 4000 })
    view.unmount()
  }, 15_000)

  it('flags duplicates and merges one into the record that is kept', async () => {
    const view = mount('/prospects/p1')
    await screen.findByRole('heading', { level: 1, name: /maya chen/i }, { timeout: 4000 })
    const banner = await screen.findByText(/possible duplicate of maya chen \(acme corporation\)/i, {}, { timeout: 4000 })
    fireEvent.click(within(banner.closest('[role="status"]') as HTMLElement).getByRole('button', { name: /review & merge/i }))
    const dialog = await screen.findByRole('dialog', { name: /merge duplicates/i })
    // company differs on both records: the user picks a winner; email only differs in case
    expect(dialog.querySelector('[data-conflict="company"]')).not.toBeNull()
    expect(dialog.querySelector('[data-conflict="email"]')).toBeNull()
    fireEvent.click(within(dialog).getByRole('button', { name: /merge into maya chen/i }))
    await screen.findByText(/prospects merged/i, {}, { timeout: 4000 })
    await waitFor(() => expect(screen.queryByText(/possible duplicate of/i)).not.toBeInTheDocument(), { timeout: 4000 })
    expect(view.router.state.location.pathname).toBe('/prospects/p1')
    view.unmount()
  }, 15_000)

  it('fills a template with the prospect’s data', async () => {
    const view = mount('/prospects/p2')
    await screen.findByRole('heading', { level: 1, name: /jonas weber/i }, { timeout: 4000 })
    fireEvent.click(screen.getByRole('button', { name: /^templates$/i }))
    const dialog = await screen.findByRole('dialog', { name: /use a template/i })
    fireEvent.click(await within(dialog).findByRole('button', { name: /follow-up email template/i }, { timeout: 4000 }))
    await waitFor(() => expect(within(dialog).getByTestId('template-preview')).toHaveTextContent(/Hi Jonas,/), { timeout: 4000 })
    expect(within(dialog).getByRole('link', { name: /open in mail app/i }).getAttribute('href')).toMatch(/^mailto:jonas%40nordlichtgmbh\.com\?subject=/)
    view.unmount()
  }, 12_000)

  it('writes a grounded proposal with sources and a computed total', async () => {
    const view = mount('/prospects/p9')
    await screen.findByRole('heading', { level: 1, name: /grace kim/i }, { timeout: 4000 })
    fireEvent.click(await screen.findByRole('button', { name: /^write proposal$/i }, { timeout: 4000 }))
    const dialog = await screen.findByRole('dialog', { name: /write a proposal/i })
    fireEvent.change(within(dialog).getByLabelText(/brief/i), { target: { value: 'website refresh' } })
    fireEvent.click(within(dialog).getByRole('button', { name: /generate proposal/i }))
    const preview = await within(dialog).findByTestId('proposal-preview', {}, { timeout: 6000 })
    expect(preview).toHaveTextContent(/website refresh/)
    expect(within(dialog).getByText('Rate card 2026')).toBeInTheDocument()
    expect(within(dialog).getAllByText('$9,100').length).toBeGreaterThan(1) // total line + table
    view.unmount()
  }, 15_000)
})
