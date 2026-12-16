import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { Clock, DollarSign, Download, CalendarDays, Printer, Scale } from 'lucide-react'
import { useMemo } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Page, PageHeader } from '@/components/page'
import { Badge, Button, Card, CardHeader, EmptyState, Field, Input, Select, Skeleton } from '@/components/ui'
import { StatCard } from '@/features/dashboard/stat-card'
import { downloadBlob } from '@/features/import-export/hooks'
import { useProjects } from '@/features/projects/hooks'
import { useProspects } from '@/features/prospects/hooks'
import { api, errorMessage } from '@/lib/api'
import { formatCurrency, formatDayHeading, formatDuration, formatTime, parseISODate } from '@/lib/format'
import { toastError } from '@/lib/optimistic'
import { qk } from '@/lib/query-keys'
import { cn } from '@/lib/utils'
import type { Timesheet, TimesheetBillable, TimesheetFilters, TimesheetLine } from '@/types'
import { formatRange, presetRange, RANGE_PRESETS, toHours, type RangePreset } from './timesheet-range'

const BILLABLE_OPTIONS: { value: TimesheetBillable; label: string }[] = [
  { value: 'all', label: 'All time' },
  { value: 'billable', label: 'Billable only' },
  { value: 'non_billable', label: 'Non-billable only' },
]

/** Filters live in the URL so a timesheet can be bookmarked or linked from a project. */
function useTimesheetParams() {
  const [params, setParams] = useSearchParams()
  const preset = (params.get('range') as RangePreset | null) ?? 'this_week'
  const custom = preset === 'custom'
  const range = custom ? { from: params.get('from') ?? presetRange('this_week').from, to: params.get('to') ?? presetRange('this_week').to } : presetRange(RANGE_PRESETS.some((p) => p.value === preset) ? preset : 'this_week')
  const filters: TimesheetFilters = {
    ...range,
    projectId: params.get('projectId') || undefined,
    prospectId: params.get('prospectId') || undefined,
    billable: (params.get('billable') as TimesheetBillable | null) || 'all',
  }
  const update = (patch: Record<string, string | null>) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        for (const [k, v] of Object.entries(patch)) {
          if (v === null || v === '') next.delete(k)
          else next.set(k, v)
        }
        return next
      },
      { replace: true },
    )
  return { preset, filters, update }
}

function groupByDate(lines: TimesheetLine[]) {
  const map = new Map<string, TimesheetLine[]>()
  for (const l of lines) map.set(l.date, [...(map.get(l.date) ?? []), l])
  return [...map.entries()]
}

export default function TimesheetPage() {
  const { preset, filters, update } = useTimesheetParams()
  const projects = useProjects()
  const prospects = useProspects()
  const query = useQuery({ queryKey: qk.timesheet(filters), queryFn: () => api.reports.timesheet(filters), placeholderData: keepPreviousData })
  const csv = useMutation({
    mutationFn: () => api.reports.timesheetCsv(filters),
    onSuccess: ({ blob, filename }) => downloadBlob(blob, filename),
    onError: (e) => toastError(e, 'Could not download the CSV'),
  })
  const sheet = query.data
  const invalidRange = Boolean(filters.from && filters.to && filters.to < filters.from)

  return (
    <Page title="Timesheet">
      <div className="print:hidden">
        <PageHeader
          eyebrow={
            <Link to="/time" className="hover:text-fg">
              Time tracking
            </Link>
          }
          title="Timesheet"
          description="Hours by day, project and task, ready to send to a client."
          actions={
            <>
              <Button variant="secondary" leftIcon={<Printer />} onClick={() => window.print()} disabled={!sheet?.entries.length}>
                Print
              </Button>
              <Button variant="primary" leftIcon={<Download />} loading={csv.isPending} onClick={() => csv.mutate()} disabled={!sheet?.entries.length}>
                Download CSV
              </Button>
            </>
          }
        />
        <Card className="mb-4 p-4">
          <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Timesheet filters" onSubmit={(e) => e.preventDefault()}>
            <Field label="Period">
              <Select
                value={preset}
                options={RANGE_PRESETS}
                onChange={(e) => {
                  const value = e.target.value as RangePreset
                  if (value === 'custom') update({ range: 'custom', from: filters.from ?? null, to: filters.to ?? null })
                  else update({ range: value === 'this_week' ? null : value, from: null, to: null })
                }}
              />
            </Field>
            {preset === 'custom' ? (
              <div className="grid grid-cols-2 gap-2">
                <Field label="From">
                  <Input type="date" value={filters.from} max={filters.to} onChange={(e) => update({ from: e.target.value })} />
                </Field>
                <Field label="To" error={invalidRange ? 'Must be after the start' : undefined}>
                  <Input type="date" value={filters.to} min={filters.from} onChange={(e) => update({ to: e.target.value })} />
                </Field>
              </div>
            ) : (
              <Field label="Dates">
                <Input value={formatRange(filters.from!, filters.to!)} readOnly tabIndex={-1} aria-readonly="true" />
              </Field>
            )}
            <Field label="Client or project">
              <Select
                value={filters.projectId ? `project:${filters.projectId}` : filters.prospectId ? `client:${filters.prospectId}` : ''}
                placeholder="Everything"
                options={[
                  ...(projects.data ?? []).map((p) => ({ value: `project:${p.id}`, label: `Project · ${p.name}` })),
                  ...(prospects.data ?? []).filter((p) => p.stage === 'won' || (projects.data ?? []).some((pr) => pr.prospectId === p.id)).map((p) => ({ value: `client:${p.id}`, label: `Client · ${p.company || p.name}` })),
                ]}
                onChange={(e) => {
                  const [kind, id] = e.target.value.split(':')
                  update({ projectId: kind === 'project' ? id : null, prospectId: kind === 'client' ? id : null })
                }}
              />
            </Field>
            <Field label="Billable">
              <Select value={filters.billable} options={BILLABLE_OPTIONS} onChange={(e) => update({ billable: e.target.value === 'all' ? null : e.target.value })} />
            </Field>
          </form>
        </Card>
      </div>

      {query.isLoading ? (
        <TimesheetSkeleton />
      ) : query.isError || !sheet ? (
        <Card>
          <EmptyState title="Couldn’t load the timesheet" description={errorMessage(query.error, 'Check the dates and try again.')} action={<Button onClick={() => query.refetch()}>Retry</Button>} />
        </Card>
      ) : (
        <div className={cn('space-y-4 transition-opacity', query.isPlaceholderData && 'opacity-60')} aria-busy={query.isFetching || undefined}>
          <PrintHeader sheet={sheet} />
          <Summary sheet={sheet} />
          {sheet.entries.length === 0 ? (
            <Card>
              <EmptyState
                icon={<Clock />}
                title="No finished time in this period"
                description="Start a timer or log time on the Time page, then come back for a client-ready timesheet."
                action={
                  <Link to="/time" className="text-sm font-medium text-accent hover:underline">
                    Go to time tracking
                  </Link>
                }
              />
            </Card>
          ) : (
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px] print:block">
              <EntriesTable sheet={sheet} />
              <div className="space-y-4 print:mt-6">
                <ByProject sheet={sheet} />
                <ByDay sheet={sheet} />
              </div>
            </div>
          )}
        </div>
      )}
    </Page>
  )
}

function PrintHeader({ sheet }: { sheet: Timesheet }) {
  const scope = sheet.project?.name ?? (sheet.client ? sheet.client.company || sheet.client.name : null)
  return (
    <div className="hidden print:mb-6 print:block">
      <p className="text-xs uppercase tracking-wide text-fg-subtle">Timesheet</p>
      <p className="text-2xl font-semibold">{scope ?? 'All work'}</p>
      <p className="text-sm">{formatRange(sheet.from, sheet.to)}</p>
      <p className="mt-2 text-sm text-fg-muted">
        {sheet.freelancer.businessName ?? sheet.freelancer.name} · {sheet.freelancer.email}
      </p>
    </div>
  )
}

function Summary({ sheet }: { sheet: Timesheet }) {
  const t = sheet.totals
  const billablePct = t.minutes ? Math.round((t.billableMinutes / t.minutes) * 100) : 0
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatCard label="Hours" value={t.minutes / 60} format={(v) => `${v.toFixed(1)}h`} icon={<Clock />} tone="accent" hint={`${t.entries} entr${t.entries === 1 ? 'y' : 'ies'}`} />
      <StatCard label="Billable" value={t.billableMinutes / 60} format={(v) => `${v.toFixed(1)}h`} icon={<Scale />} hint={`${billablePct}% of tracked`} />
      <StatCard label="Amount" value={t.amount} format={(v) => formatCurrency(v, sheet.currency)} icon={<DollarSign />} tone="success" hint="billable × rate" />
      <StatCard label="Active days" value={t.activeDays} icon={<CalendarDays />} hint={`of ${t.days} in range`} />
    </div>
  )
}

function EntriesTable({ sheet }: { sheet: Timesheet }) {
  const groups = useMemo(() => groupByDate(sheet.entries), [sheet.entries])
  return (
    <Card className="overflow-hidden">
      <CardHeader title="Entries" description={`${formatRange(sheet.from, sheet.to)} · ${sheet.timezone}`} />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <caption className="sr-only">Time entries grouped by day</caption>
          <thead>
            <tr className="border-y border-border bg-surface-2/50 text-left text-xs text-fg-subtle">
              <th scope="col" className="px-4 py-2 font-medium sm:px-5">Work</th>
              <th scope="col" className="px-2 py-2 font-medium">Time</th>
              <th scope="col" className="px-2 py-2 text-right font-medium">Hours</th>
              <th scope="col" className="px-4 py-2 text-right font-medium sm:px-5">Amount</th>
            </tr>
          </thead>
          {groups.map(([date, lines]) => {
            const minutes = lines.reduce((a, l) => a + l.minutes, 0)
            return (
              <tbody key={date} className="break-inside-avoid">
                <tr className="bg-surface-2/30">
                  <th scope="rowgroup" colSpan={2} className="px-4 pb-1 pt-3 text-left text-xs font-semibold sm:px-5">
                    {formatDayHeading(date)} <span className="font-normal text-fg-subtle">· {parseISODate(date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
                  </th>
                  <td className="px-2 pb-1 pt-3 text-right text-xs font-semibold tabular-nums">{toHours(minutes)}</td>
                  <td />
                </tr>
                {lines.map((l) => (
                  <tr key={l.id} className="border-b border-border/60 last:border-0">
                    <td className="px-4 py-2 sm:px-5">
                      <p className="font-medium">{l.taskTitle ?? l.description ?? 'Untitled work'}</p>
                      <p className="text-xs text-fg-subtle">
                        {[l.projectName, l.clientName].filter(Boolean).join(' · ') || 'No project'}
                        {l.taskTitle && l.description ? ` — ${l.description}` : ''}
                      </p>
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 text-xs text-fg-muted tabular-nums">
                      {formatTime(l.startedAt)}–{formatTime(l.endedAt)}
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums">{toHours(l.minutes)}</td>
                    <td className="px-4 py-2 text-right tabular-nums sm:px-5">
                      {l.billable ? formatCurrency(l.amount, sheet.currency) : <Badge>Non-billable</Badge>}
                      {l.invoiceNumber && <p className="text-[11px] text-fg-subtle">{l.invoiceNumber}</p>}
                    </td>
                  </tr>
                ))}
              </tbody>
            )
          })}
          <tfoot>
            <tr className="border-t-2 border-border font-semibold">
              <th scope="row" colSpan={2} className="px-4 py-3 text-left sm:px-5">Total</th>
              <td className="px-2 py-3 text-right tabular-nums">{toHours(sheet.totals.minutes)}</td>
              <td className="px-4 py-3 text-right tabular-nums sm:px-5">{formatCurrency(sheet.totals.amount, sheet.currency)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </Card>
  )
}

function ByProject({ sheet }: { sheet: Timesheet }) {
  const max = Math.max(...sheet.byProject.map((p) => p.minutes), 1)
  return (
    <Card>
      <CardHeader title="By project" />
      <ul className="space-y-2.5 px-4 pb-4 sm:px-5">
        {sheet.byProject.map((p) => (
          <li key={p.projectId ?? 'none'}>
            <div className="flex items-baseline justify-between gap-2 text-[13px]">
              <span className="truncate font-medium">{p.projectName ?? 'No project'}</span>
              <span className="shrink-0 tabular-nums text-fg-muted">{formatDuration(p.minutes)}</span>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-3" aria-hidden="true">
              <div className="h-full rounded-full" style={{ width: `${(p.minutes / max) * 100}%`, background: p.color ?? 'var(--accent)' }} />
            </div>
            <p className="mt-0.5 text-[11px] text-fg-subtle">
              {p.clientName ? `${p.clientName} · ` : ''}
              {formatCurrency(p.amount, sheet.currency)}
            </p>
          </li>
        ))}
      </ul>
    </Card>
  )
}

function ByDay({ sheet }: { sheet: Timesheet }) {
  const max = Math.max(...sheet.byDay.map((d) => d.minutes), 1)
  const days = sheet.byDay.length > 31 ? sheet.byDay.filter((d) => d.minutes > 0) : sheet.byDay
  return (
    <Card className="print:hidden">
      <CardHeader title="By day" />
      <ol className="flex h-28 items-end gap-0.5 px-4 pb-4 sm:px-5" aria-label="Hours per day">
        {days.map((d) => (
          <li key={d.date} className="flex h-full min-w-0 flex-1 flex-col justify-end" title={`${d.date}: ${formatDuration(d.minutes)}`}>
            <span className="sr-only">
              {d.date}: {toHours(d.minutes)} hours
            </span>
            <span className="block rounded-t bg-accent/30" style={{ height: `${(d.minutes / max) * 100}%` }} aria-hidden="true">
              <span className="block rounded-t bg-accent" style={{ height: d.minutes ? `${(d.billableMinutes / d.minutes) * 100}%` : 0 }} />
            </span>
          </li>
        ))}
      </ol>
    </Card>
  )
}

function TimesheetSkeleton() {
  return (
    <div className="space-y-4" aria-hidden="true">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-24 rounded-2xl" />
        ))}
      </div>
      <Skeleton className="h-80 rounded-2xl" />
    </div>
  )
}
