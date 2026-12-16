import { ArrowLeft, BadgeCheck, Check, CircleDollarSign, Clock, FolderKanban, MoreHorizontal, Pencil, Printer, ReceiptText, Send, Trash2, Undo2, UserRound } from 'lucide-react'
import { motion } from 'motion/react'
import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Page } from '@/components/page'
import { Button, Card, CardBody, CardHeader, ConfirmDialog, Dialog, DropdownMenu, EmptyState, Field, Input, Skeleton, type MenuItem } from '@/components/ui'
import { formatCurrency, formatDateTime, formatDuration, formatShortDate, toISODate } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { InvoiceDetail } from '@/types'
import { useDeleteInvoice, useInvoice, useUpdateInvoice } from './hooks'
import { InvoiceComposer } from './invoice-composer'
import { InvoiceDocument } from './invoice-document'
import { InvoiceStatusBadge } from './status'
import { LoadError } from '@/components/load-error'
import { isNotFound } from '@/lib/api'

export function MarkPaidDialog({ open, onClose, invoice }: { open: boolean; onClose: () => void; invoice: InvoiceDetail }) {
  const update = useUpdateInvoice()
  const [today] = useState(() => toISODate(new Date()))
  const [date, setDate] = useState(today)
  const formId = useId()
  const valid = !!date && date <= today
  const submit = (e?: FormEvent) => {
    e?.preventDefault()
    if (!valid || update.isPending) return
    // Noon local time keeps the calendar day stable across time zones.
    const paidAt = date === today ? new Date().toISOString() : new Date(`${date}T12:00:00`).toISOString()
    update.mutate({ id: invoice.id, patch: { status: 'paid', paidAt } }, { onSuccess: onClose })
  }
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="sm"
      title={`Record payment for ${invoice.number}`}
      description={`${formatCurrency(invoice.total, invoice.currency, { cents: true })} from ${invoice.clientCompany ?? invoice.clientName}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form={formId} leftIcon={<Check />} loading={update.isPending} disabled={!valid}>
            Mark as paid
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} className="p-5" noValidate>
        <Field label="Payment received on" error={date > today ? 'Can’t be in the future' : undefined}>
          <Input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} data-autofocus />
        </Field>
      </form>
    </Dialog>
  )
}

function TimelineRow({ icon, label, at, tone, last }: { icon: ReactNode; label: string; at: string | null; tone: string; last?: boolean }) {
  return (
    <li className="relative flex gap-3 pb-4 last:pb-0">
      {!last && <span className="absolute left-[13px] top-7 h-[calc(100%-1.5rem)] w-px bg-border" aria-hidden="true" />}
      <span className={cn('flex size-7 shrink-0 items-center justify-center rounded-full [&_svg]:size-3.5', at ? tone : 'bg-surface-2 text-fg-subtle')}>{icon}</span>
      <div className="min-w-0 pt-0.5 text-[13px]">
        <p className={cn('font-medium', !at && 'text-fg-subtle')}>{label}</p>
        <p className="text-xs text-fg-subtle">{at ? formatDateTime(at) : 'Not yet'}</p>
      </div>
    </li>
  )
}

export default function InvoiceDetailPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const invoice = useInvoice(id)
  const { data: inv, isLoading } = invoice
  const update = useUpdateInvoice()
  const del = useDeleteInvoice()
  const [editOpen, setEditOpen] = useState(false)
  const [payOpen, setPayOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  if (isLoading)
    return (
      <Page title="Invoice">
        <Skeleton className="mb-4 h-10 w-64 rounded-lg" />
        <Skeleton className="h-[640px] rounded-2xl" />
      </Page>
    )
  if (!inv && invoice.isError && !isNotFound(invoice.error))
    return (
      <Page title="Invoice">
        <LoadError what="this invoice" error={invoice.error} onRetry={() => invoice.refetch()} />
      </Page>
    )
  if (!inv || isNotFound(invoice.error))
    return (
      <Page title="Invoice not found">
        <EmptyState icon={<ReceiptText />} title="Invoice not found" description="It may have been a draft that was deleted." action={<Button onClick={() => navigate('/invoices')}>Back to invoices</Button>} />
      </Page>
    )

  const setStatus = (status: 'draft' | 'sent' | 'paid') => update.mutate({ id: inv.id, patch: { status } })
  const isOpen = inv.status === 'sent' || inv.status === 'overdue'
  const more: MenuItem[] = [
    ...(inv.status === 'draft' ? [{ label: 'Edit draft', icon: <Pencil />, onSelect: () => setEditOpen(true) }, { label: 'Mark as paid', icon: <CircleDollarSign />, onSelect: () => setPayOpen(true) }] : []),
    ...(isOpen ? [{ label: 'Revert to draft', icon: <Undo2 />, onSelect: () => setStatus('draft') }] : []),
    ...(inv.status === 'paid' ? [{ label: 'Mark as unpaid', icon: <Undo2 />, onSelect: () => setStatus('sent') }] : []),
    { label: 'Print or save as PDF', icon: <Printer />, onSelect: () => window.print(), shortcut: '⌘P' },
    ...(inv.status === 'draft' ? [{ type: 'separator' as const }, { label: 'Delete draft', icon: <Trash2 />, danger: true, onSelect: () => setConfirmDelete(true) }] : []),
  ]

  return (
    <Page title={`${inv.number} · ${inv.clientCompany ?? inv.clientName}`} wide>
      <div className="print:hidden">
        <Link to="/invoices" className="mb-4 inline-flex items-center gap-1 text-[13px] text-fg-subtle hover:text-fg">
          <ArrowLeft className="size-3.5" /> Invoices
        </Link>
        <header className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <h1 className="truncate font-mono text-xl font-semibold tracking-tight sm:text-2xl">{inv.number}</h1>
              <InvoiceStatusBadge status={inv.status} size="md" />
            </div>
            <p className="mt-1 text-sm text-fg-muted">
              {inv.clientCompany ?? inv.clientName} · {formatCurrency(inv.total, inv.currency, { cents: true })}
              {inv.status === 'overdue' && <span className="font-medium text-rose-600 dark:text-rose-400"> · {inv.daysOverdue} day{inv.daysOverdue === 1 ? '' : 's'} overdue</span>}
              {inv.status === 'sent' && <span> · due {formatShortDate(inv.dueDate)}</span>}
              {inv.status === 'paid' && inv.paidAt && <span> · paid {formatShortDate(inv.paidAt)}</span>}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" leftIcon={<Printer />} onClick={() => window.print()}>
              Print
            </Button>
            {inv.status === 'draft' && (
              <>
                <Button variant="secondary" leftIcon={<Pencil />} onClick={() => setEditOpen(true)}>
                  Edit
                </Button>
                <Button variant="primary" leftIcon={<Send />} loading={update.isPending && update.variables?.patch.status === 'sent'} onClick={() => setStatus('sent')}>
                  Mark as sent
                </Button>
              </>
            )}
            {isOpen && (
              <Button variant="primary" leftIcon={<CircleDollarSign />} onClick={() => setPayOpen(true)}>
                Record payment
              </Button>
            )}
            <DropdownMenu
              label="Invoice actions"
              items={more}
              trigger={(tp) => (
                <Button {...tp} variant="ghost" size="icon" aria-label="More invoice actions">
                  <MoreHorizontal />
                </Button>
              )}
            />
          </div>
        </header>
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_320px] print:block">
        <motion.div initial={{ opacity: 0, y: 12, scale: 0.99 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }} className="mx-auto w-full max-w-[860px]">
          <InvoiceDocument invoice={inv} />
        </motion.div>

        <aside className="space-y-4 print:hidden">
          <Card>
            <CardHeader title="Status" />
            <CardBody className="pt-1">
              <ol>
                <TimelineRow icon={<ReceiptText />} label="Draft created" at={inv.createdAt} tone="bg-surface-3 text-fg-muted" />
                <TimelineRow icon={<Send />} label="Sent to client" at={inv.sentAt} tone="bg-sky-500/15 text-sky-600 dark:text-sky-400" />
                <TimelineRow icon={<BadgeCheck />} label="Payment received" at={inv.paidAt} tone="bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" last />
              </ol>
            </CardBody>
          </Card>
          {(inv.prospectId || inv.projectId) && (
            <Card>
              <CardHeader title="Linked to" />
              <CardBody className="space-y-1 pt-1 text-[13px]">
                {inv.prospectId && (
                  <Link to={`/prospects/${inv.prospectId}`} className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-surface-2">
                    <UserRound className="size-4 text-fg-subtle" /> {inv.clientName}
                  </Link>
                )}
                {inv.projectId && (
                  <Link to={`/projects/${inv.projectId}`} className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-surface-2">
                    <FolderKanban className="size-4 text-fg-subtle" /> {inv.projectName}
                  </Link>
                )}
              </CardBody>
            </Card>
          )}
          <Card>
            <CardHeader title="Billed time" icon={<Clock />} description={inv.timeEntries.length ? `${inv.timeEntries.length} entries · ${formatDuration(inv.billedMinutes)}` : 'No tracked time on this invoice'} />
            {inv.timeEntries.length > 0 && (
              <CardBody className="pt-0">
                <ul className="max-h-72 divide-y divide-border overflow-y-auto">
                  {inv.timeEntries.map((e) => (
                    <li key={e.id} className="flex items-center gap-2 py-2 text-[13px]">
                      <span className="w-14 shrink-0 text-xs tabular text-fg-subtle">{formatShortDate(e.startedAt)}</span>
                      <span className="min-w-0 flex-1 truncate">{e.taskTitle ?? e.description ?? 'Untitled'}</span>
                      <span className="tabular text-fg-muted">{formatDuration(e.minutes)}</span>
                    </li>
                  ))}
                </ul>
                {inv.status === 'draft' && <p className="mt-2 text-[11px] text-fg-subtle">These entries are locked while billed. Remove their line (or delete the draft) to free them.</p>}
              </CardBody>
            )}
          </Card>
        </aside>
      </div>

      <InvoiceComposer open={editOpen} onClose={() => setEditOpen(false)} invoice={inv} />
      <MarkPaidDialog key={String(payOpen)} open={payOpen} onClose={() => setPayOpen(false)} invoice={inv} />
      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={`Delete ${inv.number}?`}
        description="The draft is removed and any tracked time on it becomes unbilled again."
        confirmLabel="Delete draft"
        loading={del.isPending}
        onConfirm={() => del.mutate(inv.id, { onSuccess: () => navigate('/invoices', { replace: true }) })}
      />
    </Page>
  )
}
