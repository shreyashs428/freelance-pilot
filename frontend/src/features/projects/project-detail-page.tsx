import { ArrowLeft, Clock, Lock, MoreHorizontal, Pencil, Play, ReceiptText, Trash2, UserRound } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Page } from '@/components/page'
import { Stagger, StaggerItem } from '@/components/motion'
import { Badge, Button, Card, CardBody, CardHeader, ConfirmDialog, DropdownMenu, EmptyState, ProgressRing, Skeleton } from '@/components/ui'
import { useInvoices, useUnbilled } from '@/features/invoices/hooks'
import { InvoiceStatusBadge } from '@/features/invoices/status'
import { useTasks } from '@/features/tasks/hooks'
import { QuickAdd } from '@/features/tasks/quick-add'
import { TaskBoard } from '@/features/tasks/task-board'
import { useStartTimer, useTimeEntries } from '@/features/time/hooks'
import { useDocumentTitle } from '@/hooks/use-document-title'
import { PROJECT_STATUS_META } from '@/lib/constants'
import { formatCurrency, formatDuration, formatShortDate, formatTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import { useDeleteProject, useProject } from './hooks'
import { projectEarnings } from './project-card'
import { ProjectFormDialog } from './project-form-dialog'
import { LoadError } from '@/components/load-error'
import { isNotFound } from '@/lib/api'

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div>
      <dt className="text-[11px] font-medium uppercase tracking-wider text-fg-subtle">{label}</dt>
      <dd className={cn('text-lg font-semibold tabular', tone)}>{value}</dd>
      {sub && <dd className="text-xs tabular text-fg-subtle">{sub}</dd>}
    </div>
  )
}

export default function ProjectDetailPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const project = useProject(id)
  const p = project.data
  useDocumentTitle(p?.name ?? 'Project')
  const user = useAuthStore((s) => s.user)
  const currency = user?.currency ?? 'USD'
  const filters = useMemo(() => ({ projectId: id, includeDone: true }), [id])
  const tasks = useTasks(filters, { enabled: !!id })
  const entries = useTimeEntries(id ? { projectId: id } : {})
  const start = useStartTimer()
  const del = useDeleteProject()
  const openCreate = useUiStore((s) => s.openCreate)
  const unbilled = useUnbilled({ projectId: id, entries: false }, !!id)
  const invoices = useInvoices(id ? { projectId: id } : {})
  const [editOpen, setEditOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  if (project.isLoading)
    return (
      <Page title="Project">
        <Skeleton className="mb-6 h-40 rounded-xl" />
        <Skeleton className="h-72 rounded-xl" />
      </Page>
    )
  if (!p && project.isError && !isNotFound(project.error))
    return (
      <Page title="Project">
        <LoadError what="this project" error={project.error} onRetry={() => project.refetch()} />
      </Page>
    )
  if (!p || isNotFound(project.error))
    return (
      <Page title="Project not found">
        <EmptyState title="Project not found" action={<Button onClick={() => navigate('/projects')}>Back to projects</Button>} />
      </Page>
    )

  const earned = projectEarnings(p, user?.hourlyRate ?? 0)
  const progress = p.taskCount ? (p.doneTaskCount / p.taskCount) * 100 : 0
  const rate = p.hourlyRate ?? user?.hourlyRate ?? 0
  const budgetPct = p.budget ? (earned / p.budget) * 100 : 0

  return (
    <Page title={p.name} wide>
      <Link to="/projects" className="mb-4 inline-flex items-center gap-1 text-[13px] text-fg-subtle hover:text-fg">
        <ArrowLeft className="size-3.5" /> Projects
      </Link>
      <Stagger className="space-y-4">
        <StaggerItem>
          <Card className="overflow-hidden">
            <div className="h-2" style={{ background: `linear-gradient(90deg, ${p.color}, ${p.color}66)` }} />
            <CardBody className="flex flex-col gap-5 md:flex-row md:items-center">
              <ProgressRing value={progress} size={72} stroke={6} color={p.color} label={`${Math.round(progress)}% complete`}>
                <span className="text-sm font-semibold tabular">{Math.round(progress)}%</span>
              </ProgressRing>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="truncate text-xl font-semibold tracking-tight sm:text-2xl">{p.name}</h1>
                  <Badge className={PROJECT_STATUS_META[p.status].className}>{PROJECT_STATUS_META[p.status].label}</Badge>
                </div>
                <p className="mt-1 flex flex-wrap items-center gap-1.5 text-sm text-fg-muted">
                  <UserRound className="size-3.5" />
                  {p.prospectId ? (
                    <Link to={`/prospects/${p.prospectId}`} className="hover:text-accent">
                      {p.prospectName}
                    </Link>
                  ) : (
                    'Internal'
                  )}
                  {(p.startDate || p.dueDate) && (
                    <span className="text-fg-subtle">
                      · {p.startDate ? formatShortDate(p.startDate) : '…'} → {p.dueDate ? formatShortDate(p.dueDate) : '…'}
                    </span>
                  )}
                </p>
                {p.description && <p className="mt-2 max-w-2xl text-[13px] text-fg-muted">{p.description}</p>}
              </div>
              <dl className="grid grid-cols-3 gap-6">
                <Stat label="Tracked" value={formatDuration(p.trackedMinutes)} sub={`@ ${formatCurrency(rate, currency)}/h`} />
                <Stat label="Earned" value={formatCurrency(earned, currency)} sub={`${formatDuration(p.billableMinutes ?? 0)} billable`} />
                <Stat
                  label="Budget"
                  value={p.budget ? formatCurrency(p.budget, currency) : '—'}
                  sub={p.budget ? `${Math.round(budgetPct)}% used` : undefined}
                  tone={budgetPct > 100 ? 'text-rose-600 dark:text-rose-400' : undefined}
                />
              </dl>
              <div className="flex gap-2 md:flex-col">
                <Button size="sm" variant="secondary" leftIcon={<Play />} onClick={() => start.mutate({ projectId: p.id, billable: true })} loading={start.isPending}>
                  Start timer
                </Button>
                <DropdownMenu
                  label="Project actions"
                  items={[
                    { label: 'Edit project', icon: <Pencil />, onSelect: () => setEditOpen(true) },
                    { label: 'Create invoice', icon: <ReceiptText />, onSelect: () => openCreate('invoice', { projectId: p.id, prospectId: p.prospectId ?? undefined }) },
                    { type: 'separator' },
                    { label: 'Delete project', icon: <Trash2 />, danger: true, onSelect: () => setConfirmDelete(true) },
                  ]}
                  trigger={(tp) => (
                    <Button {...tp} size="sm" variant="ghost" leftIcon={<MoreHorizontal />}>
                      More
                    </Button>
                  )}
                />
              </div>
            </CardBody>
          </Card>
        </StaggerItem>

        {(unbilled.data?.minutes ?? 0) > 0 && (
          <StaggerItem>
            <div className="flex flex-col gap-3 rounded-xl border border-accent/25 bg-gradient-to-r from-indigo-500/10 via-violet-500/5 to-transparent px-4 py-3 sm:flex-row sm:items-center">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
                <ReceiptText className="size-4" />
              </span>
              <p className="flex-1 text-[13px]">
                <span className="font-semibold tabular">{formatDuration(unbilled.data!.minutes)}</span> of billable time isn’t invoiced yet
                <span className="text-fg-muted tabular"> · ≈ {formatCurrency(unbilled.data!.amount, currency)}</span>
              </p>
              <Button size="sm" variant="primary" leftIcon={<ReceiptText />} onClick={() => openCreate('invoice', { projectId: p.id, prospectId: p.prospectId ?? undefined })}>
                Create invoice
              </Button>
            </div>
          </StaggerItem>
        )}

        <StaggerItem className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Tasks</h2>
          </div>
          <QuickAdd defaults={{ projectId: p.id, prospectId: p.prospectId ?? undefined }} placeholder={`Add a task to ${p.name}…`} />
          <TaskBoard tasks={tasks.data ?? []} filters={filters} loading={tasks.isLoading} />
        </StaggerItem>

        <StaggerItem>
          <Card>
            <CardHeader title="Time entries" description={`${entries.data?.length ?? 0} entries · ${formatDuration((entries.data ?? []).reduce((s, e) => s + e.minutes, 0))}`} icon={<Clock />} />
            <CardBody className="pt-2">
              {(entries.data ?? []).length === 0 ? (
                <p className="text-[13px] text-fg-subtle">No time tracked on this project yet.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {(entries.data ?? []).slice(0, 25).map((e) => (
                    <li key={e.id} className="flex items-center gap-3 py-2 text-[13px]">
                      <span className="w-20 shrink-0 text-xs tabular text-fg-subtle">{formatShortDate(e.startedAt)}</span>
                      <span className="min-w-0 flex-1 truncate">{e.taskTitle ?? e.description ?? 'Untitled'}</span>
                      <span className="hidden text-xs tabular text-fg-subtle sm:inline">
                        {formatTime(e.startedAt)}–{e.endedAt ? formatTime(e.endedAt) : 'now'}
                      </span>
                      {!e.billable && <Badge>Non-billable</Badge>}
                      {e.invoiceId && (
                        <Link to={`/invoices/${e.invoiceId}`} className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-700 hover:underline dark:text-emerald-300">
                          <Lock className="size-3" />
                          {e.invoiceNumber}
                        </Link>
                      )}
                      <span className="w-14 text-right font-medium tabular">{formatDuration(e.minutes)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardBody>
          </Card>
        </StaggerItem>
        {(invoices.data?.length ?? 0) > 0 && (
          <StaggerItem>
            <Card>
              <CardHeader title="Invoices" icon={<ReceiptText />} description={`${formatCurrency((invoices.data ?? []).filter((i) => i.status === 'paid').reduce((s, i) => s + i.total, 0), currency)} paid`} />
              <CardBody className="pt-1">
                <ul className="divide-y divide-border">
                  {(invoices.data ?? []).map((inv) => (
                    <li key={inv.id}>
                      <Link to={`/invoices/${inv.id}`} className="flex items-center gap-3 py-2 text-[13px] hover:text-accent">
                        <span className="font-mono text-xs">{inv.number}</span>
                        <span className="flex-1 truncate text-xs text-fg-subtle">{formatShortDate(inv.issueDate)}</span>
                        <InvoiceStatusBadge status={inv.status} />
                        <span className="w-24 text-right font-medium tabular">{formatCurrency(inv.total, inv.currency, { cents: true })}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </CardBody>
            </Card>
          </StaggerItem>
        )}
      </Stagger>
      <ProjectFormDialog open={editOpen} onClose={() => setEditOpen(false)} project={p} />
      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={`Delete ${p.name}?`}
        description="Tasks stay but will no longer belong to a project. This can’t be undone."
        loading={del.isPending}
        onConfirm={() => del.mutate(p.id, { onSuccess: () => navigate('/projects', { replace: true }) })}
      />
    </Page>
  )
}
