import { formatCurrency, parseISODate } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { InvoiceDetail } from '@/types'

const longDate = (iso: string) => parseISODate(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })
const qty = (n: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(n)

function Lines({ text, className }: { text: string | null | undefined; className?: string }) {
  if (!text) return null
  return (
    <div className={className}>
      {text.split('\n').map((line, i) => (
        <div key={i}>{line}</div>
      ))}
    </div>
  )
}

const STAMP: Partial<Record<InvoiceDetail['status'], { label: string; className: string }>> = {
  paid: { label: 'Paid', className: 'border-emerald-500/70 text-emerald-600' },
  overdue: { label: 'Overdue', className: 'border-rose-500/70 text-rose-600' },
  draft: { label: 'Draft', className: 'border-zinc-400/70 text-zinc-500' },
}

/**
 * The invoice as the client sees it: a white "paper" sheet in both themes, laid out to print
 * cleanly on A4/Letter via the browser (see the print rules in index.css).
 */
export function InvoiceDocument({ invoice, className }: { invoice: InvoiceDetail; className?: string }) {
  const money = (v: number) => formatCurrency(v, invoice.currency, { cents: true })
  const from = invoice.from
  const stamp = STAMP[invoice.status]
  const hasTime = invoice.items.some((i) => i.source === 'time')
  return (
    <article
      className={cn('invoice-paper relative overflow-hidden rounded-2xl bg-white text-zinc-800 shadow-[0_30px_80px_-30px_rgb(15_23_42/0.45)] ring-1 ring-zinc-900/5', className)}
      aria-label={`Invoice ${invoice.number}`}
    >
      <div className="h-1.5 bg-gradient-to-r from-indigo-500 via-violet-500 to-fuchsia-500" aria-hidden="true" />
      {stamp && (
        <div
          className={cn('pointer-events-none absolute right-10 top-28 rotate-[-14deg] rounded-lg border-[3px] px-4 py-1 text-2xl font-black uppercase tracking-[0.2em] opacity-80 sm:right-16', stamp.className)}
          aria-hidden="true"
        >
          {stamp.label}
        </div>
      )}
      <div className="space-y-10 p-6 sm:p-10">
        <header className="flex flex-col justify-between gap-6 sm:flex-row">
          <div className="space-y-1 text-[13px] leading-relaxed text-zinc-500">
            <div className="text-lg font-semibold tracking-tight text-zinc-900">{from.businessName || from.name}</div>
            {from.businessName && <div>{from.name}</div>}
            <Lines text={from.businessAddress} />
            <div>{from.email}</div>
            {from.taxId && <div>Tax ID: {from.taxId}</div>}
          </div>
          <div className="sm:text-right">
            <div className="bg-gradient-to-r from-indigo-600 to-violet-600 bg-clip-text text-3xl font-bold uppercase tracking-[0.18em] text-transparent">Invoice</div>
            <div className="mt-1 font-mono text-sm text-zinc-500">{invoice.number}</div>
          </div>
        </header>

        <section className="grid gap-6 text-[13px] sm:grid-cols-[1.4fr_1fr_1fr]">
          <div>
            <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-zinc-400">Bill to</div>
            <div className="font-semibold text-zinc-900">{invoice.clientCompany || invoice.clientName}</div>
            {invoice.clientCompany && <div className="text-zinc-600">{invoice.clientName}</div>}
            <Lines text={invoice.clientAddress} className="text-zinc-500" />
            {invoice.clientEmail && <div className="text-zinc-500">{invoice.clientEmail}</div>}
          </div>
          <div className="space-y-3">
            <div>
              <div className="mb-0.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-zinc-400">Issued</div>
              <div className="text-zinc-900">{longDate(invoice.issueDate)}</div>
            </div>
            <div>
              <div className="mb-0.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-zinc-400">Due</div>
              <div className={cn('text-zinc-900', invoice.status === 'overdue' && 'font-semibold text-rose-600')}>{longDate(invoice.dueDate)}</div>
            </div>
          </div>
          <div className="rounded-xl bg-zinc-50 p-4 ring-1 ring-zinc-900/5 sm:text-right">
            <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-zinc-400">{invoice.status === 'paid' ? 'Paid' : 'Amount due'}</div>
            <div className="mt-1 text-2xl font-semibold tracking-tight text-zinc-900 tabular">{money(invoice.status === 'paid' ? invoice.total : invoice.amountDue)}</div>
            {invoice.projectName && <div className="mt-1 truncate text-xs text-zinc-500">{invoice.projectName}</div>}
          </div>
        </section>

        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr className="border-b-2 border-zinc-900 text-left text-[10px] uppercase tracking-[0.14em] text-zinc-500">
              <th scope="col" className="py-2 pr-4 font-semibold">
                Description
              </th>
              <th scope="col" className="w-20 py-2 pr-4 text-right font-semibold">
                {hasTime ? 'Qty / hrs' : 'Qty'}
              </th>
              <th scope="col" className="w-28 py-2 pr-4 text-right font-semibold">
                Rate
              </th>
              <th scope="col" className="w-28 py-2 text-right font-semibold">
                Amount
              </th>
            </tr>
          </thead>
          <tbody>
            {invoice.items.map((it) => (
              <tr key={it.id} className="break-inside-avoid border-b border-zinc-200 align-top">
                <td className="py-3 pr-4 text-zinc-900">
                  {it.description}
                  {it.source === 'time' && <div className="text-[11px] text-zinc-400">Tracked time</div>}
                </td>
                <td className="py-3 pr-4 text-right tabular text-zinc-600">{qty(it.quantity)}</td>
                <td className="py-3 pr-4 text-right tabular text-zinc-600">{money(it.unitPrice)}</td>
                <td className="py-3 text-right font-medium tabular text-zinc-900">{money(it.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="flex flex-col-reverse justify-between gap-8 sm:flex-row">
          <div className="max-w-sm space-y-4 text-[13px] text-zinc-500">
            {invoice.notes && (
              <div>
                <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-zinc-400">Notes</div>
                <Lines text={invoice.notes} />
              </div>
            )}
            {from.paymentInstructions && (
              <div>
                <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-zinc-400">How to pay</div>
                <Lines text={from.paymentInstructions} />
              </div>
            )}
          </div>
          <dl className="w-full space-y-2 text-[13px] sm:w-72">
            <div className="flex justify-between text-zinc-500">
              <dt>Subtotal</dt>
              <dd className="tabular text-zinc-900">{money(invoice.subtotal)}</dd>
            </div>
            {invoice.discount > 0 && (
              <div className="flex justify-between text-zinc-500">
                <dt>Discount</dt>
                <dd className="tabular text-zinc-900">−{money(invoice.discount)}</dd>
              </div>
            )}
            {(invoice.taxRate > 0 || invoice.taxAmount > 0) && (
              <div className="flex justify-between text-zinc-500">
                <dt>Tax ({invoice.taxRate}%)</dt>
                <dd className="tabular text-zinc-900">{money(invoice.taxAmount)}</dd>
              </div>
            )}
            <div className="flex justify-between border-t-2 border-zinc-900 pt-2 text-base font-semibold text-zinc-900">
              <dt>Total {invoice.currency}</dt>
              <dd className="tabular">{money(invoice.total)}</dd>
            </div>
          </dl>
        </div>

        <footer className="border-t border-zinc-200 pt-4 text-center text-[11px] text-zinc-400">
          {invoice.number} · {from.businessName || from.name} · Please include the invoice number with your payment.
        </footer>
      </div>
    </article>
  )
}
