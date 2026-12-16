import { formatCurrency } from '@/lib/format'
import type { InvoiceStatus, InvoiceViewStatus } from '@/types'

/** Round to cents exactly like the backend: half away from zero, without float artefacts. */
export const round2 = (n: number) => (Math.sign(n) * Math.round(Number((Math.abs(n) * 100).toPrecision(15)))) / 100 || 0

/** A line's amount: quantity × unit price, rounded to cents. */
export const lineAmount = (quantity: number, unitPrice: number) => round2((Number(quantity) || 0) * (Number(unitPrice) || 0))

export interface InvoiceTotals {
  subtotal: number
  discount: number
  taxAmount: number
  total: number
}

/**
 * Mirrors the backend: tax is charged on the discounted subtotal.
 * A discount larger than the subtotal is clamped here (the server rejects it).
 */
export function computeTotals(lines: { amount: number }[], taxRate: number, discount: number): InvoiceTotals {
  const subtotal = round2(lines.reduce((s, l) => s + (Number(l.amount) || 0), 0))
  const d = Math.min(Math.max(0, Number(discount) || 0), subtotal)
  const taxable = round2(subtotal - d)
  const taxAmount = round2((taxable * Math.max(0, Number(taxRate) || 0)) / 100)
  return { subtotal, discount: round2(d), taxAmount, total: round2(taxable + taxAmount) }
}

/** Sent invoices past their due date read as overdue (the server derives it the same way). */
export function viewStatus(status: InvoiceStatus, dueDate: string, today: string): InvoiceViewStatus {
  return status === 'sent' && dueDate < today ? 'overdue' : status
}

/** Whole days from `a` to `b` (both `YYYY-MM-DD`). */
export function daysBetween(a: string, b: string) {
  return Math.round((Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) - Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10))) / 86_400_000)
}

/** `INV-YYYY-NNNN`, one past the highest number already used that year. */
export function nextInvoiceNumber(existing: string[], year: number) {
  const prefix = `INV-${year}-`
  const max = existing.filter((n) => n.startsWith(prefix)).reduce((m, n) => Math.max(m, Number(n.slice(prefix.length)) || 0), 0)
  return `${prefix}${String(max + 1).padStart(4, '0')}`
}

/** Hours as shown on an invoice line (2 decimals), from minutes. */
export const hoursFromMinutes = (minutes: number) => round2(minutes / 60)

export interface PreviewEntry {
  id: string
  taskId: string | null
  taskTitle: string | null
  projectId: string | null
  projectName: string | null
  minutes: number
  rate: number
}

export interface PreviewLine {
  key: string
  description: string
  minutes: number
  quantity: number
  unitPrice: number
  amount: number
  entryCount: number
}

/**
 * Client-side preview of the time lines the server will create:
 * one line per task at a rate, and one per project (at a rate) for task-less entries.
 */
export function previewTimeLines(entries: PreviewEntry[]): PreviewLine[] {
  const lines = new Map<string, PreviewLine>()
  for (const e of entries) {
    if (e.minutes <= 0) continue
    const key = `${e.taskId ? `t:${e.taskId}` : `p:${e.projectId ?? 'none'}`}@${e.rate}`
    const line = lines.get(key) ?? { key, description: e.taskTitle ?? e.projectName ?? 'Professional services', minutes: 0, quantity: 0, unitPrice: e.rate, amount: 0, entryCount: 0 }
    line.minutes += e.minutes
    line.entryCount++
    line.quantity = hoursFromMinutes(line.minutes)
    line.amount = lineAmount(line.quantity, line.unitPrice)
    lines.set(key, line)
  }
  return [...lines.values()]
}

/**
 * Sum of invoice amounts that never adds two currencies together: "$1,200.00", or
 * "€300.00 + $1,200.00" when the list mixes currencies (invoices keep the currency they were issued in).
 */
export function sumByCurrency(items: { amount: number; currency: string }[], opts: { cents?: boolean } = { cents: true }): string {
  const sums = new Map<string, number>()
  for (const i of items) sums.set(i.currency, round2((sums.get(i.currency) ?? 0) + (Number(i.amount) || 0)))
  if (!sums.size) return formatCurrency(0, 'USD', opts)
  return [...sums.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([currency, amount]) => formatCurrency(amount, currency, opts))
    .join(' + ')
}
