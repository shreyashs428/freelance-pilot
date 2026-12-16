import { ChevronLeft, ChevronRight, Clock, DollarSign, FileSpreadsheet, Lock, Play, Plus, ReceiptText, Square, Trash2, Zap } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from 'recharts'
import { axisProps, ChartTooltip } from '@/components/chart-tooltip'
import { Page, PageHeader } from '@/components/page'
import { Badge, Button, buttonClasses, Card, CardBody, CardHeader, Dialog, EmptyState, Field, Input, Select, Skeleton, Switch, Tooltip } from '@/components/ui'
import { useProjects } from '@/features/projects/hooks'
import { useTasks } from '@/features/tasks/hooks'
import { useNow } from '@/hooks/use-now'
import { addDays, formatClock, formatCurrency, formatDayHeading, formatDuration, formatShortDate, formatTime, parseISODate, startOfWeek, toISODate } from '@/lib/format'
import { useToday } from '@/hooks/use-today'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth'
import type { TimeEntry } from '@/types'
import { billableEarnings } from './earnings'
import { manualRange } from './manual-range'
import { useCreateTimeEntry, useDeleteTimeEntry, useRunningTimer, useStartTimer, useStopTimer, useTimeEntries, useUpdateTimeEntry } from './hooks'
import { LoadError } from '@/components/load-error'

function LiveTimer() {
  const { data: running, isLoading } = useRunningTimer()
  const start = useStartTimer()
  const stop = useStopTimer()
  const tasks = useTasks({ includeDone: false })
  const projects = useProjects()
  const now = useNow(1000, !!running)
  const [description, setDescription] = useState('')
  const [taskId, setTaskId] = useState('')
  const [projectId, setProjectId] = useState('')
  const [billable, setBillable] = useState(true)
  const elapsed = running ? (now - new Date(running.startedAt).getTime()) / 1000 : 0

  const onStart = (e: FormEvent) => {
    e.preventDefault()
    const task = tasks.data?.find((t) => t.id === taskId)
    start.mutate({ description: description.trim() || null, taskId: taskId || null, projectId: projectId || task?.projectId || null, billable })
  }

  return (
    <Card className="relative overflow-hidden">
      <AnimatePresence>
        {running && (
          <motion.div
            className="pointer-events-none absolute inset-0 bg-gradient-to-br from-rose-500/10 via-transparent to-violet-500/10"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            aria-hidden="true"
          />
        )}
      </AnimatePresence>
      <CardBody className="relative">
        {isLoading ? (
          <Skeleton className="h-28 w-full" />
        ) : running ? (
          <div className="flex flex-col items-center gap-4 py-2 text-center sm:flex-row sm:text-left">
            <div className="flex-1">
              <div className="flex items-center justify-center gap-2 text-xs font-medium text-rose-600 sm:justify-start dark:text-rose-400">
                <span className="relative flex size-2">
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-rose-500 opacity-60" />
                  <span className="relative inline-flex size-2 rounded-full bg-rose-500" />
                </span>
                Tracking since {formatTime(running.startedAt)}
              </div>
              <div className="mt-1 font-mono text-5xl font-semibold tracking-tight tabular sm:text-6xl" role="timer" aria-live="off">
                {formatClock(elapsed)}
              </div>
              <p className="mt-1 truncate text-sm text-fg-muted">
                {running.taskTitle ?? running.description ?? 'Untitled'} {running.projectName && <span className="text-fg-subtle">· {running.projectName}</span>}
                {!running.billable && <Badge className="ml-2">Non-billable</Badge>}
              </p>
            </div>
            <motion.button
              whileHover={{ scale: 1.04 }}
              whileTap={{ scale: 0.95 }}
              type="button"
              onClick={() => stop.mutate()}
              disabled={stop.isPending}
              className="flex size-20 items-center justify-center rounded-full bg-rose-500 text-white shadow-[0_12px_40px_-8px_rgb(244_63_94/0.7)]"
              aria-label="Stop timer"
            >
              <Square className="size-7 fill-current" />
            </motion.button>
          </div>
        ) : (
          <form onSubmit={onStart} className="flex flex-col gap-4 lg:flex-row lg:items-end">
            <div className="grid flex-1 gap-3 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr]">
              <Field label="What are you working on?" className="sm:col-span-2 lg:col-span-1">
                <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Homepage wireframes" />
              </Field>
              <Field label="Task">
                <Select value={taskId} onChange={(e) => setTaskId(e.target.value)} placeholder="No task" options={(tasks.data ?? []).map((t) => ({ value: t.id, label: t.title }))} />
              </Field>
              <Field label="Project">
                <Select value={projectId} onChange={(e) => setProjectId(e.target.value)} placeholder="No project" options={(projects.data ?? []).map((p) => ({ value: p.id, label: p.name }))} />
              </Field>
            </div>
            <div className="flex items-center gap-4">
              <label className="flex items-center gap-2 text-[13px] text-fg-muted">
                <Switch checked={billable} onChange={setBillable} label="Billable" /> Billable
              </label>
              <motion.button
                whileHover={{ scale: 1.04 }}
                whileTap={{ scale: 0.95 }}
                type="submit"
                disabled={start.isPending}
                className="flex size-16 items-center justify-center rounded-full bg-accent-gradient text-white shadow-[0_12px_40px_-8px_rgb(99_102_241/0.7)]"
                aria-label="Start timer"
              >
                <Play className="ml-1 size-6 fill-current" />
              </motion.button>
            </div>
          </form>
        )}
      </CardBody>
    </Card>
  )
}

export function ManualEntryDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const create = useCreateTimeEntry()
  const today = useToday()
  const tasks = useTasks({ includeDone: true })
  const projects = useProjects()
  const [date, setDate] = useState(() => toISODate(new Date()))
  const [from, setFrom] = useState('09:00')
  const [to, setTo] = useState('10:00')
  const [description, setDescription] = useState('')
  const [taskId, setTaskId] = useState('')
  const [projectId, setProjectId] = useState('')
  const [billable, setBillable] = useState(true)
  const [error, setError] = useState<string | null>(null)
  // Every opening starts a fresh entry for today: the dialog stays mounted, so without this it reopened with
  // the last entry's text and times (logging it twice with one click) and the day it was first opened.
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setDate(today)
      setFrom('09:00')
      setTo('10:00')
      setDescription('')
      setTaskId('')
      setProjectId('')
      setBillable(true)
      setError(null)
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const span = manualRange(date, from, to)
    if (!span || span.minutes <= 0) return setError('Enter a start and an end time that differ')
    setError(null)
    const task = tasks.data?.find((t) => t.id === taskId)
    create.mutate(
      {
        description: description.trim() || null,
        taskId: taskId || null,
        projectId: projectId || task?.projectId || null,
        startedAt: span.startedAt.toISOString(),
        endedAt: span.endedAt.toISOString(),
        billable,
      },
      { onSuccess: onClose },
    )
  }
  const range = manualRange(date, from, to)
  const mins = range?.minutes ?? 0

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Log time manually"
      footer={
        <>
          <span className="mr-auto text-[13px] tabular text-fg-muted">{formatDuration(mins)}</span>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="manual-time" loading={create.isPending}>
            Log time
          </Button>
        </>
      }
    >
      <form id="manual-time" onSubmit={submit} className="grid gap-4 p-5 sm:grid-cols-3" noValidate>
        <Field label="Description" className="sm:col-span-3">
          <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What did you work on?" maxLength={500} data-autofocus />
        </Field>
        <Field label="Date">
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="From">
          <Input type="time" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="To" error={error} hint={range?.overnight ? 'Ends the next day' : undefined}>
          <Input type="time" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <Field label="Task" className="sm:col-span-3">
          <Select value={taskId} onChange={(e) => setTaskId(e.target.value)} placeholder="No task" options={(tasks.data ?? []).map((t) => ({ value: t.id, label: t.title }))} />
        </Field>
        <Field label="Project" className="sm:col-span-2">
          <Select value={projectId} onChange={(e) => setProjectId(e.target.value)} placeholder="No project" options={(projects.data ?? []).map((p) => ({ value: p.id, label: p.name }))} />
        </Field>
        <div className="flex items-end pb-2">
          <label className="flex items-center gap-2 text-[13px] text-fg-muted">
            <Switch checked={billable} onChange={setBillable} label="Billable" /> Billable
          </label>
        </div>
      </form>
    </Dialog>
  )
}

function EntryRow({ e }: { e: TimeEntry }) {
  const del = useDeleteTimeEntry()
  const update = useUpdateTimeEntry()
  const billed = !!e.invoiceId
  return (
    <motion.li
      layout="position"
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, height: 0, paddingTop: 0, paddingBottom: 0, transition: { duration: 0.18 } }}
      className="group flex items-center gap-3 overflow-hidden px-4 py-2.5 text-[13px] sm:px-5"
    >
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{e.taskTitle ?? e.description ?? 'Untitled'}</p>
        <p className="truncate text-[11px] text-fg-subtle">
          {e.projectName ?? 'No project'}
          {e.taskTitle && e.description ? ` · ${e.description}` : ''}
        </p>
      </div>
      <span className="hidden text-xs tabular text-fg-subtle sm:inline">
        {formatTime(e.startedAt)} – {e.endedAt ? formatTime(e.endedAt) : 'now'}
      </span>
      {billed ? (
        <Tooltip content="Billed — locked until it’s removed from the draft invoice">
          <Link to={`/invoices/${e.invoiceId}`} className="inline-flex h-6 items-center gap-1 rounded-full bg-emerald-500/12 px-2 font-mono text-[11px] font-medium text-emerald-700 ring-1 ring-inset ring-emerald-500/25 hover:bg-emerald-500/20 dark:text-emerald-300">
            <Lock className="size-3" />
            <span className="hidden sm:inline">{e.invoiceNumber ?? 'Invoiced'}</span>
          </Link>
        </Tooltip>
      ) : (
        <Tooltip content={e.billable ? 'Billable — click to mark non-billable' : 'Non-billable — click to mark billable'}>
          <button
            type="button"
            onClick={() => update.mutate({ id: e.id, patch: { billable: !e.billable } })}
            className={cn('flex size-7 items-center justify-center rounded-md transition-colors', e.billable ? 'text-emerald-600 hover:bg-emerald-500/10 dark:text-emerald-400' : 'text-fg-subtle hover:bg-surface-2')}
            aria-label={e.billable ? 'Mark as non-billable' : 'Mark as billable'}
            aria-pressed={e.billable}
          >
            <DollarSign className="size-4" />
          </button>
        </Tooltip>
      )}
      <span className="w-16 text-right font-semibold tabular">{formatDuration(e.minutes)}</span>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label="Delete entry"
        title={billed ? 'Billed entries can’t be deleted' : undefined}
        className="text-fg-subtle hover:text-rose-500 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
        onClick={() => del(e)}
        disabled={!e.endedAt || billed}
      >
        <Trash2 />
      </Button>
    </motion.li>
  )
}

export default function TimePage() {
  const [weekOffset, setWeekOffset] = useState(0)
  const [manualOpen, setManualOpen] = useState(false)
  const user = useAuthStore((s) => s.user)
  const currency = user?.currency ?? 'USD'
  const rate = user?.hourlyRate ?? 0
  const today = useToday()
  const weekStart = useMemo(() => addDays(startOfWeek(parseISODate(today)), weekOffset * 7), [today, weekOffset])
  const from = toISODate(weekStart)
  const to = toISODate(addDays(weekStart, 6))
  const entries = useTimeEntries({ from, to })
  const list = useMemo(() => entries.data ?? [], [entries.data])

  const days = useMemo(
    () =>
      Array.from({ length: 7 }, (_, i) => {
        const d = toISODate(addDays(weekStart, i))
        const minutes = list.filter((e) => toISODate(new Date(e.startedAt)) === d).reduce((s, e) => s + e.minutes, 0)
        return { date: d, label: addDays(weekStart, i).toLocaleDateString(undefined, { weekday: 'short' }), hours: +(minutes / 60).toFixed(2), isToday: d === today }
      }),
    [list, weekStart, today],
  )
  const grouped = useMemo(() => {
    const m = new Map<string, TimeEntry[]>()
    for (const e of list) {
      const d = toISODate(new Date(e.startedAt))
      m.set(d, [...(m.get(d) ?? []), e])
    }
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]))
  }, [list])
  const total = list.reduce((s, e) => s + e.minutes, 0)
  const billable = list.filter((e) => e.billable).reduce((s, e) => s + e.minutes, 0)
  const uninvoiced = list.filter((e) => e.billable && e.endedAt && !e.invoiceId).reduce((s, e) => s + e.minutes, 0)
  const projectList = useProjects().data
  const earnings = useMemo(() => billableEarnings(list, projectList ?? [], rate), [list, projectList, rate])

  return (
    <Page title="Time">
      <PageHeader
        title="Time tracking"
        description="Every billable minute, accounted for."
        actions={
          <>
            <Link to="/timesheet" className={buttonClasses('ghost', 'md')}>
              <FileSpreadsheet /> Timesheet
            </Link>
            <Button variant="secondary" leftIcon={<Plus />} onClick={() => setManualOpen(true)}>
              Log time
            </Button>
          </>
        }
      />
      <div className="space-y-4">
        <LiveTimer />
        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader
              title={weekOffset === 0 ? 'This week' : `Week of ${formatShortDate(weekStart)}`}
              description={`${formatShortDate(weekStart)} – ${formatShortDate(addDays(weekStart, 6))}`}
              action={
                <>
                  <Button size="icon-xs" variant="ghost" aria-label="Previous week" onClick={() => setWeekOffset((w) => w - 1)}>
                    <ChevronLeft />
                  </Button>
                  <Button size="xs" variant="ghost" onClick={() => setWeekOffset(0)} disabled={weekOffset === 0}>
                    Today
                  </Button>
                  <Button size="icon-xs" variant="ghost" aria-label="Next week" onClick={() => setWeekOffset((w) => w + 1)} disabled={weekOffset >= 0}>
                    <ChevronRight />
                  </Button>
                </>
              }
            />
            <CardBody>
              <div className="h-52" role="img" aria-label={`Hours per day: ${days.map((d) => `${d.label} ${d.hours}h`).join(', ')}`}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={days} margin={{ top: 8, right: 4, left: -24, bottom: 0 }}>
                    <defs>
                      <linearGradient id="timeBar" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#8b5cf6" />
                        <stop offset="100%" stopColor="#6366f1" />
                      </linearGradient>
                    </defs>
                    <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
                    <XAxis dataKey="label" {...axisProps} />
                    <YAxis {...axisProps} allowDecimals={false} unit="h" />
                    <RTooltip cursor={{ fill: 'var(--accent-soft)' }} content={<ChartTooltip format={(v) => formatDuration(v * 60)} />} />
                    <Bar dataKey="hours" radius={[6, 6, 2, 2]} maxBarSize={40} animationDuration={700}>
                      {days.map((d) => (
                        <Cell key={d.date} fill="url(#timeBar)" fillOpacity={d.isToday ? 1 : 0.75} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Week summary" />
            <CardBody className="space-y-4">
              {[
                { icon: Clock, label: 'Total tracked', value: formatDuration(total) },
                { icon: Zap, label: 'Billable', value: `${formatDuration(billable)} · ${total ? Math.round((billable / total) * 100) : 0}%` },
                { icon: DollarSign, label: earnings.rate === null ? 'Earnings (at project rates)' : `Earnings @ ${formatCurrency(earnings.rate, currency)}/h`, value: formatCurrency(earnings.amount, currency) },
                { icon: ReceiptText, label: 'Billable, not yet invoiced', value: formatDuration(uninvoiced), to: '/invoices' },
              ].map(({ icon: Icon, label, value, to }) => (
                <div key={label} className="flex items-center gap-3">
                  <span className="flex size-9 items-center justify-center rounded-lg bg-accent-soft text-accent">
                    <Icon className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs text-fg-subtle">{label}</div>
                    <div className="text-base font-semibold tabular">{value}</div>
                  </div>
                  {to && uninvoiced > 0 && (
                    <Link to={to} className="text-xs font-medium text-accent hover:underline">
                      Invoice
                    </Link>
                  )}
                </div>
              ))}
            </CardBody>
          </Card>
        </div>

        {entries.isLoading ? (
          <Skeleton className="h-60 rounded-xl" />
        ) : entries.isError && !entries.data ? (
          <LoadError what="your time entries" error={entries.error} onRetry={() => entries.refetch()} />
        ) : grouped.length === 0 ? (
          <Card>
            <EmptyState icon={<Clock />} title="No time this week" description="Start the timer above (or press S anywhere) or log time manually. Billable entries flow straight into invoices and the timesheet." />
          </Card>
        ) : (
          grouped.map(([day, items], i) => (
            <motion.div key={day} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0, transition: { delay: Math.min(i, 6) * 0.04, duration: 0.25 } }}>
              <Card>
                <div className="flex items-center justify-between border-b border-border px-4 py-2.5 sm:px-5">
                  <h3 className="text-[13px] font-semibold">{formatDayHeading(day)}</h3>
                  <span className="text-[13px] font-semibold tabular text-fg-muted">{formatDuration(items.reduce((s, e) => s + e.minutes, 0))}</span>
                </div>
                <ul className="divide-y divide-border">
                  <AnimatePresence initial={false}>
                    {items.map((e) => (
                      <EntryRow key={e.id} e={e} />
                    ))}
                  </AnimatePresence>
                </ul>
              </Card>
            </motion.div>
          ))
        )}
      </div>
      <ManualEntryDialog open={manualOpen} onClose={() => setManualOpen(false)} />
    </Page>
  )
}
