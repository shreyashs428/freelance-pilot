import { Plus, ReceiptText } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button, Card, CardBody, CardHeader } from '@/components/ui'
import { formatCurrency, formatDuration } from '@/lib/format'
import { useUiStore } from '@/stores/ui'
import type { ID } from '@/types'
import { useInvoices, useUnbilled } from './hooks'
import { sumByCurrency } from './invoice-math'
import { InvoiceStatusBadge } from './status'

/** A client's invoices and unbilled time, with a shortcut to bill them. */
export function ClientInvoicesCard({ prospectId, currency }: { prospectId: ID; currency: string }) {
  const invoices = useInvoices({ prospectId })
  const unbilled = useUnbilled({ prospectId, entries: false })
  const openCreate = useUiStore((s) => s.openCreate)
  const list = invoices.data ?? []
  const open = list.filter((i) => i.status === 'sent' || i.status === 'overdue')
  const owed = open.length ? sumByCurrency(open.map((i) => ({ amount: i.total, currency: i.currency })), {}) : null
  const minutes = unbilled.data?.minutes ?? 0
  if (!list.length && !minutes) return null
  return (
    <Card>
      <CardHeader
        title="Invoices"
        icon={<ReceiptText />}
        description={owed ? `${owed} outstanding` : list.length ? 'All paid up' : undefined}
        action={
          <Button size="xs" variant="ghost" leftIcon={<Plus />} onClick={() => openCreate('invoice', { prospectId })}>
            New
          </Button>
        }
      />
      <CardBody className="space-y-2 pt-1">
        {minutes > 0 && (
          <button
            type="button"
            onClick={() => openCreate('invoice', { prospectId })}
            className="flex w-full items-center justify-between rounded-lg bg-accent-soft px-2.5 py-2 text-left text-xs text-accent transition-colors hover:bg-accent/20"
          >
            <span>{formatDuration(minutes)} unbilled</span>
            <span className="font-semibold tabular">≈ {formatCurrency(unbilled.data?.amount ?? 0, currency)}</span>
          </button>
        )}
        <ul className="space-y-0.5">
          {list.slice(0, 6).map((inv) => (
            <li key={inv.id}>
              <Link to={`/invoices/${inv.id}`} className="flex items-center gap-2 rounded-lg px-1.5 py-1.5 text-[13px] hover:bg-surface-2/70">
                <span className="font-mono text-xs text-fg-muted">{inv.number}</span>
                <span className="flex-1" />
                <InvoiceStatusBadge status={inv.status} />
                <span className="w-20 text-right font-medium tabular">{formatCurrency(inv.total, inv.currency)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </CardBody>
    </Card>
  )
}
