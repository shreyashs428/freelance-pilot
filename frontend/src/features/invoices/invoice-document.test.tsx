import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { InvoiceDetail } from '@/types'
import { InvoiceDocument } from './invoice-document'

const base: InvoiceDetail = {
  id: 'i1',
  number: 'INV-2026-0007',
  status: 'sent',
  prospectId: null,
  projectId: null,
  projectName: 'Website rebuild',
  clientName: 'Maya Chen',
  clientCompany: 'Acme Corp',
  clientEmail: 'maya@acme.com',
  clientAddress: '1 Loop Road\nCupertino',
  issueDate: '2026-03-01',
  dueDate: '2026-03-15',
  currency: 'USD',
  taxRate: 10,
  discount: 100,
  subtotal: 1100,
  taxAmount: 100,
  total: 1100,
  amountDue: 1100,
  daysOverdue: 0,
  notes: 'Thanks!',
  sentAt: '2026-03-01T10:00:00Z',
  paidAt: null,
  itemCount: 2,
  billedMinutes: 360,
  createdAt: '2026-03-01T09:00:00Z',
  updatedAt: '2026-03-01T10:00:00Z',
  items: [
    { id: 'l1', description: 'Homepage build', quantity: 6, unitPrice: 150, amount: 900, source: 'time', minutes: 360 },
    { id: 'l2', description: 'Hosting setup', quantity: 1, unitPrice: 200, amount: 200, source: 'manual', minutes: null },
  ],
  from: { name: 'Alex Rivera', email: 'alex@studio.dev', businessName: 'Rivera Studio', businessAddress: '221 Market St\nSan Francisco', taxId: 'US-123', paymentInstructions: 'Wire to Rivera Studio' },
  timeEntries: [],
}

describe('InvoiceDocument', () => {
  it('renders sender, client, lines and totals', () => {
    render(<InvoiceDocument invoice={base} />)
    const doc = screen.getByRole('article', { name: /invoice INV-2026-0007/i })
    expect(within(doc).getByText('Rivera Studio')).toBeInTheDocument()
    expect(within(doc).getByText('Tax ID: US-123')).toBeInTheDocument()
    expect(within(doc).getByText('Acme Corp')).toBeInTheDocument()
    expect(within(doc).getByText('Cupertino')).toBeInTheDocument()
    const rows = within(doc).getAllByRole('row')
    expect(rows).toHaveLength(3) // header + 2 lines
    expect(within(rows[1]).getByText('Homepage build')).toBeInTheDocument()
    expect(within(rows[1]).getByText('Tracked time')).toBeInTheDocument()
    expect(within(doc).getByText('Tax (10%)')).toBeInTheDocument()
    expect(within(doc).getByText('Discount')).toBeInTheDocument()
    expect(within(doc).getByText('Wire to Rivera Studio')).toBeInTheDocument()
    expect(within(doc).getByText(/amount due/i)).toBeInTheDocument()
  })

  it('stamps paid and overdue invoices', () => {
    const { rerender } = render(<InvoiceDocument invoice={{ ...base, status: 'paid', amountDue: 0, paidAt: '2026-03-10T12:00:00Z' }} />)
    expect(screen.getAllByText(/^paid$/i).length).toBeGreaterThan(0)
    rerender(<InvoiceDocument invoice={{ ...base, status: 'overdue', daysOverdue: 3 }} />)
    expect(screen.getByText(/^overdue$/i)).toBeInTheDocument()
  })
})
