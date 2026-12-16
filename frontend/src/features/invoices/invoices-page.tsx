import { AlertTriangle, ArrowRight, CircleDollarSign, Clock, Plus, ReceiptText, Search, Wallet } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Stagger, StaggerItem } from '@/components/motion'
import { Page, PageHeader } from '@/components/page'
import { ShowMore } from '@/components/show-more'
import { useProgressiveList } from '@/hooks/use-progressive-list'
import { Button, Card, CardHeader, EmptyState, Input, Skeleton, Tabs } from '@/components/ui'
import { StatCard } from '@/features/dashboard/stat-card'
import { formatCurrency, formatDue, formatDuration, formatShortDate } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import type { Invoice, InvoiceSummary, UnbilledGroup } from '@/types'
import { useInvoices, useInvoiceSummary, useUnbilled } from './hooks'
import { sumByCurrency } from './invoice-math'
import { InvoiceStatusBadge } from './status'
import { LoadError } from '@/components/load-error'

type Tab = 'all' | 'outstanding' | 'overdue' | 'draft' | 'paid'
const TABS: Tab[] = ['all', 'outstanding', 'overdue', 'draft', 'paid']
const TAB_LABEL: Record<Tab, string> = { all: 'All', outstanding: 'Outstanding', overdue: 'Overdue', draft: 'Drafts', paid: 'Paid' }

const matchesTab = (inv: Pick<Invoice, 'status'>, tab: Tab) =>
  tab === 'all' || inv.status === tab || (tab === 'outstanding' && (inv.status === 'sent' || inv.status === 'overdue'))

function SummaryCards({ s, currency }: { s: InvoiceSummary; currency: string }) {
  const money = (v: number) => formatCurrency(v, currency, { compact: v >= 100_000 })
  return (
    <Stagger className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StaggerItem>
        <StatCard label="Outstanding" value={s.outstanding} format={money} icon={<Wallet />} tone="accent" hint={`${s.outstandingCount} open invoice${s.outstandingCount === 1 ? '' : 's'}`} />
      </StaggerItem>
      <StaggerItem>
        <StatCard
          label="Overdue"
          value={s.overdue}
          format={money}
          icon={<AlertTriangle />}
          tone={s.overdueCount ? 'danger' : 'default'}
          delta={s.overdueCount ? { label: `${s.overdueCount} late`, positive: false } : undefined}
          hint={s.overdueCount ? undefined : 'nothing late'}
        />
      </StaggerItem>
      <StaggerItem>
        <StatCard label="Paid this month" value={s.paidThisMonth} format={money} icon={<CircleDollarSign />} tone="success" hint={s.draftCount ? `${s.draftCount} draft${s.draftCount === 1 ? '' : 's'} waiting` : 'collected'} />
      </StaggerItem>
      <StaggerItem>
        <StatCard label="Ready to bill" value={s.unbilled.amount} format={(v) => `≈ ${money(v)}`} icon={<Clock />} hint={`${formatDuration(s.unbilled.minutes)} unbilled`} />
      </StaggerItem>
    </Stagger>
  )
}

/** Invoices issued in another currency are never added to the totals above; say what was left out. */
export function OtherCurrenciesNote({ s }: { s: InvoiceSummary }) {
  const others = (s.otherCurrencies ?? []).filter((o) => o.outstanding > 0 || o.paidThisMonth > 0)
  if (!others.length) return null
  const parts = others.map((o) =>
    [o.outstanding > 0 && `${formatCurrency(o.outstanding, o.currency, { cents: true })} outstanding`, o.paidThisMonth > 0 && `${formatCurrency(o.paidThisMonth, o.currency, { cents: true })} paid this month`].filter(Boolean).join(', '),
  )
  return (
    <p className="mt-2 px-1 text-xs text-fg-subtle" role="note">
      Not included above (issued in another currency): {parts.join('; ')}.
    </p>
  )
}

function ReadyToBill({ groups, currency }: { groups: UnbilledGroup[]; currency: string }) {
  const openCreate = useUiStore((s) => s.openCreate)
  if (!groups.length) return null
  return (
    <Card className="overflow-hidden">
      <CardHeader title="Ready to bill" description="Billable time that isn’t on an invoice yet" icon={<Clock />} />
      <ul className="divide-y divide-border">
        {groups.slice(0, 5).map((g, i) => (
          <motion.li key={g.projectId ?? 'none'} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0, transition: { delay: i * 0.05 } }} className="flex items-center gap-3 px-4 py-2.5 sm:px-5">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium">{g.projectName ?? 'Time without a project'}</p>
              <p className="truncate text-[11px] text-fg-subtle">
                {g.prospectName ?? 'No client'} · {formatDuration(g.minutes)} since {formatShortDate(g.oldestStartedAt)}
              </p>
            </div>
            <span className="text-[13px] font-semibold tabular">≈ {formatCurrency(g.amount, currency)}</span>
            <Button
              size="xs"
              variant="subtle"
              disabled={!g.projectId && !g.prospectId}
              onClick={() => openCreate('invoice', { projectId: g.projectId ?? undefined, prospectId: g.prospectId ?? undefined })}
            >
              Invoice
            </Button>
          </motion.li>
        ))}
      </ul>
    </Card>
  )
}

function WhoOwes({ s, currency }: { s: InvoiceSummary; currency: string }) {
  const max = Math.max(1, ...s.byClient.map((c) => c.outstanding))
  return (
    <Card>
      <CardHeader title="Who owes you" description={s.byClient.length ? `${s.byClient.length} client${s.byClient.length === 1 ? '' : 's'}` : undefined} />
      {s.byClient.length === 0 ? (
        <EmptyState compact icon={<CircleDollarSign />} title="All settled" description="No sent invoices are waiting for payment." />
      ) : (
        <ul className="space-y-3 px-4 pb-4 sm:px-5">
          {s.byClient.slice(0, 6).map((c, i) => (
            <li key={c.key}>
              <div className="mb-1 flex items-baseline justify-between gap-2 text-[13px]">
                <span className="truncate font-medium">{c.clientCompany ?? c.clientName}</span>
                <span className="shrink-0 font-semibold tabular">{formatCurrency(c.outstanding, currency)}</span>
              </div>
              <div className="flex h-1.5 overflow-hidden rounded-full bg-surface-2" role="img" aria-label={`${formatCurrency(c.overdue, currency)} overdue of ${formatCurrency(c.outstanding, currency)}`}>
                <motion.div className="h-full bg-rose-500" initial={{ width: 0 }} animate={{ width: `${(c.overdue / max) * 100}%` }} transition={{ duration: 0.7, delay: i * 0.06 }} />
                <motion.div className="h-full bg-accent" initial={{ width: 0 }} animate={{ width: `${((c.outstanding - c.overdue) / max) * 100}%` }} transition={{ duration: 0.7, delay: i * 0.06 + 0.1 }} />
              </div>
              <p className="mt-1 text-[11px] text-fg-subtle">
                {c.invoiceCount} invoice{c.invoiceCount === 1 ? '' : 's'}
                {c.maxDaysOverdue > 0 ? <span className="text-rose-600 dark:text-rose-400"> · {c.maxDaysOverdue} days late</span> : ` · due ${formatShortDate(c.oldestDueDate)}`}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

function InvoiceRow({ inv, index }: { inv: Invoice; index: number }) {
  const due = formatDue(inv.dueDate)
  const dueText = inv.status === 'paid' ? (inv.paidAt ? `Paid ${formatShortDate(inv.paidAt)}` : 'Paid') : inv.status === 'draft' ? `Issue ${formatShortDate(inv.issueDate)}` : due.tone === 'overdue' ? due.label : `Due ${due.tone === 'today' || due.tone === 'soon' ? due.label.toLowerCase() : due.label}`
  return (
    <motion.li layout="position" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0, transition: { delay: Math.min(index, 12) * 0.025 } }} exit={{ opacity: 0, transition: { duration: 0.1 } }}>
      <Link to={`/invoices/${inv.id}`} className="group grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-3 transition-colors hover:bg-surface-2/60 sm:grid-cols-[120px_1fr_140px_100px_120px] sm:px-5">
        <span className="font-mono text-[13px] font-medium text-fg-muted group-hover:text-accent">{inv.number}</span>
        <span className="row-span-2 self-center text-right text-[15px] font-semibold tabular sm:order-last sm:row-span-1 sm:text-[13px]">{formatCurrency(inv.total, inv.currency, { cents: true })}</span>
        <span className="min-w-0">
          <span className="block truncate text-[13px] font-medium">{inv.clientCompany ?? inv.clientName}</span>
          <span className="block truncate text-[11px] text-fg-subtle">{inv.projectName ?? (inv.clientCompany ? inv.clientName : `${inv.itemCount} line${inv.itemCount === 1 ? '' : 's'}`)}</span>
        </span>
        <span className={cn('hidden text-xs sm:block', inv.status === 'overdue' ? 'font-medium text-rose-600 dark:text-rose-400' : 'text-fg-subtle')}>{dueText}</span>
        <span className="hidden sm:block">
          <InvoiceStatusBadge status={inv.status} />
        </span>
      </Link>
    </motion.li>
  )
}

export default function InvoicesPage() {
  const user = useAuthStore((s) => s.user)
  const currency = user?.currency ?? 'USD'
  const openCreate = useUiStore((s) => s.openCreate)
  const [params, setParams] = useSearchParams()
  const tab = (TABS.includes(params.get('status') as Tab) ? params.get('status') : 'all') as Tab
  const setTab = (t: Tab) => setParams(t === 'all' ? {} : { status: t }, { replace: true })
  const [q, setQ] = useState('')
  const invoices = useInvoices()
  const summary = useInvoiceSummary()
  const unbilled = useUnbilled({ entries: false })
  const all = useMemo(() => invoices.data ?? [], [invoices.data])
  const needle = q.trim().toLowerCase()
  const list = all.filter((i) => matchesTab(i, tab) && (!needle || [i.number, i.clientName, i.clientCompany, i.projectName].some((f) => f?.toLowerCase().includes(needle))))
  const page = useProgressiveList(list, { resetKey: `${tab}:${needle}` })
  const counts = Object.fromEntries(TABS.map((t) => [t, all.filter((i) => matchesTab(i, t)).length])) as Record<Tab, number>

  return (
    <Page title="Invoices" wide>
      <PageHeader
        title="Invoices"
        description="Turn tracked time into invoices, and see who still owes you."
        actions={
          <Button variant="primary" leftIcon={<Plus />} onClick={() => openCreate('invoice')}>
            New invoice
          </Button>
        }
      />
      <div className="space-y-4">
        {summary.data ? <><SummaryCards s={summary.data} currency={summary.data.currency || currency} /><OtherCurrenciesNote s={summary.data} /></> : <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-[104px] rounded-xl" />)}</div>}

        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0 space-y-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <Tabs label="Filter invoices" value={tab} onChange={setTab} items={TABS.map((t) => ({ value: t, label: TAB_LABEL[t], count: counts[t] }))} className="overflow-x-auto" />
              <Input inputSize="sm" leftIcon={<Search />} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search number or client" aria-label="Search invoices" className="sm:w-64" />
            </div>
            <Card className="overflow-hidden">
              <div className="hidden grid-cols-[120px_1fr_140px_100px_120px] gap-4 border-b border-border px-5 py-2 text-[11px] font-medium uppercase tracking-wider text-fg-subtle sm:grid">
                <span>Number</span>
                <span>Client</span>
                <span>Due</span>
                <span>Status</span>
                <span className="text-right">Amount</span>
              </div>
              {invoices.isLoading ? (
                <div className="space-y-2 p-4">
                  {Array.from({ length: 5 }, (_, i) => (
                    <Skeleton key={i} className="h-10 rounded-lg" />
                  ))}
                </div>
              ) : invoices.isError && !invoices.data ? (
                <LoadError bare what="your invoices" error={invoices.error} onRetry={() => invoices.refetch()} />
              ) : list.length === 0 ? (
                all.length === 0 ? (
                  <EmptyState
                    icon={<ReceiptText />}
                    title="No invoices yet"
                    description="Create one from your unbilled time — tracked hours become line items automatically."
                    action={
                      <Button variant="primary" leftIcon={<Plus />} onClick={() => openCreate('invoice')}>
                        Create your first invoice
                      </Button>
                    }
                  />
                ) : (
                  <EmptyState compact icon={<Search />} title={needle ? 'No matches' : `No ${TAB_LABEL[tab].toLowerCase()} invoices`} description={needle ? 'Try a different number or client name.' : undefined} />
                )
              ) : (
                <ul className="divide-y divide-border">
                  <AnimatePresence initial={false}>
                    {page.visible.map((inv, i) => (
                      <InvoiceRow key={inv.id} inv={inv} index={i} />
                    ))}
                  </AnimatePresence>
                </ul>
              )}
              <ShowMore list={page} noun="invoices" className="border-t border-border" />
            </Card>
            {list.length > 0 && (
              <p className="px-1 text-xs text-fg-subtle tabular">
                {list.length} invoice{list.length === 1 ? '' : 's'} · {sumByCurrency(list.map((i) => ({ amount: i.total, currency: i.currency })))}
              </p>
            )}
          </div>
          <div className="space-y-4">
            {summary.data && <WhoOwes s={summary.data} currency={summary.data.currency || currency} />}
            <ReadyToBill groups={unbilled.data?.groups ?? []} currency={currency} />
            {summary.data && summary.data.overdueCount > 0 && (
              <button type="button" onClick={() => setTab('overdue')} className="flex w-full items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/5 px-4 py-3 text-left text-[13px] text-rose-700 transition-colors hover:bg-rose-500/10 dark:text-rose-300">
                <AlertTriangle className="size-4 shrink-0" />
                <span className="flex-1">
                  {summary.data.overdueCount} overdue invoice{summary.data.overdueCount === 1 ? '' : 's'} — a friendly nudge usually does it.
                </span>
                <ArrowRight className="size-4" />
              </button>
            )}
          </div>
        </div>
      </div>
    </Page>
  )
}
