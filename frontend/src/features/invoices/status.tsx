import { Badge, type BadgeProps } from '@/components/ui'
import type { InvoiceViewStatus } from '@/types'
import { INVOICE_STATUS_META } from './status-meta'

export function InvoiceStatusBadge({ status, className, size }: { status: InvoiceViewStatus; className?: string; size?: BadgeProps['size'] }) {
  const meta = INVOICE_STATUS_META[status]
  return (
    <Badge tone={meta.tone} dot={meta.dot} size={size} className={className}>
      {meta.label}
    </Badge>
  )
}
