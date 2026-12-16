import { describe, expect, it } from 'vitest'
import { projectEarnings } from '@/features/projects/project-card'
import { billableEarnings } from '@/features/time/earnings'

describe('money and numbers (round 8)', () => {
  it('counts only billable time towards a project\'s earnings and budget use', () => {
    expect(projectEarnings({ billableMinutes: 120, hourlyRate: 100 }, 50)).toBe(200)
    expect(projectEarnings({ billableMinutes: 90, hourlyRate: null }, 50)).toBe(75)
  })

  it('values the week\'s billable time at each project\'s own rate', () => {
    const projects = [{ id: 'p1', hourlyRate: 150 }, { id: 'p2', hourlyRate: null }]
    const entries = [
      { minutes: 60, billable: true, projectId: 'p1' },
      { minutes: 30, billable: true, projectId: 'p2' },
      { minutes: 30, billable: true, projectId: null },
      { minutes: 600, billable: false, projectId: 'p1' },
    ]
    expect(billableEarnings(entries, projects, 100)).toEqual({ amount: 250, rate: null })
    expect(billableEarnings(entries.slice(1), projects, 100)).toEqual({ amount: 100, rate: 100 })
    expect(billableEarnings([], projects, 100)).toEqual({ amount: 0, rate: 100 })
  })
})

describe('dashboard win rate (round 8)', () => {
  it('shows a dash, not 0%, before any deal has closed', async () => {
    const { formatWinRate } = await import('@/features/dashboard/win-rate')
    expect(formatWinRate(null)).toBe('—')
    expect(formatWinRate(0)).toBe('0%')
    expect(formatWinRate(62.4)).toBe('62%')
  })
})

describe('invoice totals across currencies (round 8)', () => {
  it('never adds amounts in different currencies together', async () => {
    const { sumByCurrency } = await import('@/features/invoices/invoice-math')
    const usd = (n: number) => new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', minimumFractionDigits: 2 }).format(n)
    const eur = (n: number) => new Intl.NumberFormat(undefined, { style: 'currency', currency: 'EUR', minimumFractionDigits: 2 }).format(n)
    expect(sumByCurrency([{ amount: 100.1, currency: 'USD' }, { amount: 0.2, currency: 'USD' }])).toBe(usd(100.3))
    expect(sumByCurrency([{ amount: 1000, currency: 'USD' }, { amount: 200, currency: 'EUR' }])).toBe(`${usd(1000)} + ${eur(200)}`)
  })

  it('tells the user which receivables in another currency were left out', async () => {
    const { render, screen } = await import('@testing-library/react')
    const { OtherCurrenciesNote } = await import('@/features/invoices/invoices-page')
    const base = { currency: 'EUR', outstanding: 200, outstandingCount: 1, overdue: 0, overdueCount: 0, draftTotal: 0, draftCount: 0, paidThisMonth: 0, paidByMonth: [], unbilled: { minutes: 0, amount: 0, entryCount: 0 }, byClient: [] }
    const { container } = render(<OtherCurrenciesNote s={{ ...base, otherCurrencies: [] }} />)
    expect(container).toBeEmptyDOMElement()
    render(<OtherCurrenciesNote s={{ ...base, otherCurrencies: [{ currency: 'USD', outstanding: 1000, overdue: 0, paidThisMonth: 0, invoiceCount: 1 }] }} />)
    expect(screen.getByRole('note')).toHaveTextContent(/another currency.*1,000\.00 outstanding/)
  })
})
