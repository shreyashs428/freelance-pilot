import { describe, expect, it } from 'vitest'
import { computeTotals, daysBetween, lineAmount, nextInvoiceNumber, previewTimeLines, viewStatus } from './invoice-math'

describe('invoice math', () => {
  it('rounds line amounts to cents', () => {
    expect(lineAmount(1.5, 99.99)).toBe(149.99)
    expect(lineAmount(0.33, 90)).toBe(29.7)
    expect(lineAmount(Number.NaN, 10)).toBe(0)
  })

  it('applies tax after the discount', () => {
    expect(computeTotals([{ amount: 1000 }, { amount: 250.5 }], 10, 50.5)).toEqual({ subtotal: 1250.5, discount: 50.5, taxAmount: 120, total: 1320 })
    expect(computeTotals([], 20, 0)).toEqual({ subtotal: 0, discount: 0, taxAmount: 0, total: 0 })
  })

  it('clamps a discount larger than the subtotal (the server rejects it)', () => {
    expect(computeTotals([{ amount: 100 }], 0, 500).total).toBe(0)
  })

  it('derives overdue only for sent invoices past their due date', () => {
    expect(viewStatus('sent', '2026-03-01', '2026-03-02')).toBe('overdue')
    expect(viewStatus('sent', '2026-03-02', '2026-03-02')).toBe('sent')
    expect(viewStatus('draft', '2026-01-01', '2026-03-02')).toBe('draft')
    expect(viewStatus('paid', '2026-01-01', '2026-03-02')).toBe('paid')
    expect(daysBetween('2026-02-27', '2026-03-02')).toBe(3)
  })

  it('numbers invoices sequentially per year', () => {
    expect(nextInvoiceNumber([], 2026)).toBe('INV-2026-0001')
    expect(nextInvoiceNumber(['INV-2026-0001', 'INV-2026-0009', 'INV-2025-0042'], 2026)).toBe('INV-2026-0010')
  })

  it('previews one time line per task and rate, and one per project for task-less time', () => {
    const lines = previewTimeLines([
      { id: 'a', taskId: 't1', taskTitle: 'Charts', projectId: 'p', projectName: 'Lattice', minutes: 90, rate: 110 },
      { id: 'b', taskId: 't1', taskTitle: 'Charts', projectId: 'p', projectName: 'Lattice', minutes: 30, rate: 110 },
      { id: 'c', taskId: null, taskTitle: null, projectId: 'p', projectName: 'Lattice', minutes: 45, rate: 110 },
      { id: 'd', taskId: null, taskTitle: null, projectId: null, projectName: null, minutes: 0, rate: 95 },
    ])
    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatchObject({ description: 'Charts', quantity: 2, amount: 220, entryCount: 2 })
    expect(lines[1]).toMatchObject({ description: 'Lattice', quantity: 0.75, amount: 82.5, entryCount: 1 })
  })
})
