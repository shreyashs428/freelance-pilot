import type { BadgeTone } from '@/components/ui'
import type { InvoiceViewStatus } from '@/types'

export const INVOICE_STATUS_META: Record<InvoiceViewStatus, { label: string; tone: BadgeTone; dot: string }> = {
  draft: { label: 'Draft', tone: 'neutral', dot: 'bg-zinc-400' },
  sent: { label: 'Sent', tone: 'info', dot: 'bg-sky-500' },
  overdue: { label: 'Overdue', tone: 'danger', dot: 'bg-rose-500 animate-pulse-soft' },
  paid: { label: 'Paid', tone: 'success', dot: 'bg-emerald-500' },
}
