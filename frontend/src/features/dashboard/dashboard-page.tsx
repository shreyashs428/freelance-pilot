import { useQuery } from '@tanstack/react-query'
import { useCallback } from 'react'
import { motion } from 'motion/react'
import { AlarmClock, Briefcase, CalendarCheck, CheckCircle2, Clock, DollarSign, ListTodo, Plus, ReceiptText, Scale, Trophy } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Page } from '@/components/page'
import { Stagger, StaggerItem } from '@/components/motion'
import { Button, Card, CardHeader, CheckCircle, EmptyState, Skeleton } from '@/components/ui'
import { useAiEnabled } from '@/features/ai/hooks'
import { FollowUpRow } from '@/features/follow-ups/follow-up-row'
import { ACTIVITY_ICON, ICON_TONE } from '@/features/prospects/activity-timeline'
import { DueLabel, PriorityBadge } from '@/features/tasks/task-badges'
import { useToggleTaskDone } from '@/features/tasks/hooks'
import { useCountUp } from '@/hooks/use-count-up'
import { api, errorMessage } from '@/lib/api'
import { ACTIVITY_LABELS } from '@/lib/constants'
import { formatCurrency, formatDuration, formatRelativeTime, greeting, toISODate } from '@/lib/format'
import { qk } from '@/lib/query-keys'
import { useHiddenIds, withoutHidden } from '@/lib/undo'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import type { DashboardData, Task } from '@/types'
import { BriefingCard } from './briefing-card'
import { GettingStartedCard } from './getting-started-card'
import { IncomeGoalCard } from './income-goal-card'
import { formatWinRate } from './win-rate'
import { NextActionsCard } from './next-actions-card'
import { PipelineChart, RevenueChart, TimeChart } from './charts'
import { StatCard } from './stat-card'

export function useDashboard() {
  // Tasks deleted from a drawer opened here wait out their undo window hidden, like on the Tasks page.
  const hidden = useHiddenIds('task')
  const select = useCallback((d: DashboardData) => (hidden.length && d.todayTasks?.some((t) => hidden.includes(t.id)) ? { ...d, todayTasks: withoutHidden(d.todayTasks, hidden) } : d), [hidden])
  return useQuery({ queryKey: qk.dashboard, queryFn: () => api.dashboard(), staleTime: 20_000, select })
}

function Stats({ d, currency }: { d: DashboardData; currency: string }) {
  const money = (v: number) => formatCurrency(v, currency, { compact: v >= 100_000 })
  const billablePct = d.time.minutesThisWeek ? Math.round((d.time.billableMinutesThisWeek / d.time.minutesThisWeek) * 100) : 0
  return (
    <Stagger className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7">
      <StaggerItem>
        <StatCard label="Open tasks" value={d.tasks.open} icon={<ListTodo />} tone="accent" delta={d.tasks.completedThisWeek ? { label: `${d.tasks.completedThisWeek} done`, positive: true } : undefined} hint="this week" />
      </StaggerItem>
      <StaggerItem>
        <StatCard
          label="Due today"
          value={d.tasks.dueToday}
          icon={<AlarmClock />}
          tone={d.tasks.overdue ? 'danger' : 'default'}
          delta={d.tasks.overdue ? { label: `${d.tasks.overdue} overdue`, positive: false } : undefined}
          hint={d.tasks.overdue ? undefined : 'nothing overdue'}
        />
      </StaggerItem>
      <StaggerItem>
        <StatCard label="Pipeline value" value={d.prospects.pipelineValue} format={money} icon={<Briefcase />} hint={`${d.prospects.active} active deals`} />
      </StaggerItem>
      <StaggerItem>
        <StatCard label="Weighted value" value={d.prospects.weightedValue} format={money} icon={<Scale />} hint="× probability" />
      </StaggerItem>
      <StaggerItem>
        <StatCard
          label="Win rate"
          value={d.prospects.winRate ?? 0}
          format={(v) => formatWinRate(d.prospects.winRate, v)}
          icon={<Trophy />}
          tone="success"
          hint={d.prospects.winRate === null ? 'no deals closed yet' : `${d.prospects.won} won · ${d.prospects.lost} lost`}
        />
      </StaggerItem>
      <StaggerItem>
        <StatCard label="Hours this week" value={d.time.minutesThisWeek} format={(v) => formatDuration(v)} icon={<Clock />} hint={`${billablePct}% billable`} />
      </StaggerItem>
      <StaggerItem className="col-span-2 sm:col-span-1">
        <StatCard
          label="Earned this week"
          value={d.time.earningsThisWeek}
          format={money}
          icon={<DollarSign />}
          tone="success"
          hint={d.revenue.wonThisMonth ? `${formatCurrency(d.revenue.wonThisMonth, currency, { compact: true })} won this month` : undefined}
        />
      </StaggerItem>
    </Stagger>
  )
}

function ReceivablesCard({ d, currency }: { d: DashboardData['invoices']; currency: string }) {
  const animated = useCountUp(d.outstanding)
  const openCreate = useUiStore((s) => s.openCreate)
  const nothing = !d.outstanding && !d.unbilledMinutes && !d.paidThisMonth && !d.draftCount
  return (
    <Card className="relative overflow-hidden">
      <div className="pointer-events-none absolute -right-10 -top-12 size-40 rounded-full bg-emerald-500/10 blur-2xl" aria-hidden="true" />
      <CardHeader title="Getting paid" icon={<ReceiptText />} action={<Link to="/invoices" className="text-xs font-medium text-accent hover:underline">Invoices</Link>} />
      {nothing ? (
        <EmptyState
          compact
          icon={<ReceiptText />}
          title="No invoices yet"
          description="Track billable time, then turn it into an invoice in two clicks."
          action={
            <Button size="sm" variant="subtle" onClick={() => openCreate('invoice')}>
              New invoice
            </Button>
          }
        />
      ) : (
        <div className="space-y-3 px-4 pb-4 sm:px-5">
          <div>
            <p className="text-xs text-fg-subtle">Outstanding</p>
            <p className="text-2xl font-semibold tracking-tight tabular" aria-label={`Outstanding: ${formatCurrency(d.outstanding, currency)}`}>
              <span aria-hidden="true">{formatCurrency(animated, currency)}</span>
            </p>
            <p className="text-[11px] text-fg-subtle">
              {d.outstandingCount} open invoice{d.outstandingCount === 1 ? '' : 's'}
              {d.draftCount ? ` · ${d.draftCount} draft${d.draftCount === 1 ? '' : 's'}` : ''}
            </p>
          </div>
          <dl className="grid grid-cols-3 gap-2 text-[13px]">
            <Link to="/invoices?status=overdue" className={cn('rounded-lg p-2 transition-colors hover:bg-surface-2', d.overdueCount ? 'bg-rose-500/8' : 'bg-surface-2/50')}>
              <dt className="text-[11px] text-fg-subtle">Overdue</dt>
              <dd className={cn('font-semibold tabular', d.overdueCount && 'text-rose-600 dark:text-rose-400')}>{formatCurrency(d.overdue, currency, { compact: d.overdue >= 10_000 })}</dd>
            </Link>
            <div className="rounded-lg bg-surface-2/50 p-2">
              <dt className="text-[11px] text-fg-subtle">Paid (month)</dt>
              <dd className="font-semibold tabular text-emerald-600 dark:text-emerald-400">{formatCurrency(d.paidThisMonth, currency, { compact: d.paidThisMonth >= 10_000 })}</dd>
            </div>
            <Link to="/invoices" className="rounded-lg bg-surface-2/50 p-2 transition-colors hover:bg-surface-2">
              <dt className="text-[11px] text-fg-subtle">Unbilled</dt>
              <dd className="font-semibold tabular">{formatDuration(d.unbilledMinutes)}</dd>
            </Link>
          </dl>
        </div>
      )}
    </Card>
  )
}

function TodayTasks({ tasks }: { tasks: Task[] }) {
  const { toggle } = useToggleTaskDone()
  const openTask = useUiStore((s) => s.openTask)
  const openCreate = useUiStore((s) => s.openCreate)
  return (
    <Card>
      <CardHeader
        title="Today"
        icon={<CheckCircle2 />}
        description={tasks.length ? `${tasks.filter((t) => t.status !== 'done').length} remaining` : undefined}
        action={
          <Button size="xs" variant="ghost" leftIcon={<Plus />} onClick={() => openCreate('task', { dueDate: toISODate(new Date()) })}>
            Add
          </Button>
        }
      />
      {tasks.length === 0 ? (
        <EmptyState compact icon={<CheckCircle2 />} title="Nothing due today" description="Enjoy the breathing room — or pull something forward." />
      ) : (
        <ul className="divide-y divide-border px-1.5 pb-1.5">
          {tasks.map((t, i) => {
            const done = t.status === 'done'
            return (
              <motion.li
                key={t.id}
                layout="position"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0, transition: { delay: i * 0.03 } }}
                className="group flex items-center gap-2.5 rounded-lg px-2.5 py-2 hover:bg-surface-2/60"
              >
                <CheckCircle checked={done} onChange={() => toggle(t)} label={done ? `Mark “${t.title}” as not done` : `Complete “${t.title}”`} />
                <button type="button" onClick={() => openTask(t.id)} className={cn('min-w-0 flex-1 truncate text-left text-[13px]', done && 'text-fg-subtle line-through')}>
                  {t.title}
                </button>
                <PriorityBadge priority={t.priority} compact />
                <DueLabel date={t.dueDate} done={done} className="hidden sm:inline-flex" />
              </motion.li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}

function RecentActivity({ items }: { items: DashboardData['recentActivity'] }) {
  return (
    <Card>
      <CardHeader title="Recent activity" description="Across your pipeline" />
      {items.length === 0 ? (
        <EmptyState compact title="No activity yet" description="Log calls, emails and meetings on a prospect." />
      ) : (
        <ol className="space-y-0.5 px-1.5 pb-2">
          {items.slice(0, 8).map((a) => {
            const Icon = ACTIVITY_ICON[a.type]
            return (
              <li key={a.id}>
                <Link to={`/prospects/${a.prospectId}`} className="flex gap-2.5 rounded-lg px-2.5 py-2 hover:bg-surface-2/60">
                  <span className={cn('flex size-7 shrink-0 items-center justify-center rounded-full', ICON_TONE[a.type])}>
                    <Icon className="size-3.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-1.5 text-[13px]">
                      <span className="truncate font-medium">{a.prospectName}</span>
                      <span className="shrink-0 text-[11px] text-fg-subtle">· {ACTIVITY_LABELS[a.type]}</span>
                      <time className="ml-auto shrink-0 text-[11px] text-fg-subtle" dateTime={a.occurredAt}>
                        {formatRelativeTime(a.occurredAt)}
                      </time>
                    </span>
                    <span className="line-clamp-1 text-xs text-fg-muted">{a.content}</span>
                  </span>
                </Link>
              </li>
            )
          })}
        </ol>
      )}
    </Card>
  )
}

function DashboardSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading dashboard">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7">
        {Array.from({ length: 7 }, (_, i) => (
          <Skeleton key={i} className="h-[104px] rounded-xl" />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Skeleton className="h-72 rounded-xl lg:col-span-2" />
        <Skeleton className="h-72 rounded-xl" />
      </div>
    </div>
  )
}

export default function DashboardPage() {
  const user = useAuthStore((s) => s.user)
  const currency = user?.currency ?? 'USD'
  const ai = useAiEnabled()
  const { data, isLoading, isError, error, refetch } = useDashboard()
  const firstName = user?.name?.split(' ')[0]
  const today = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })

  return (
    <Page title="Dashboard">
      <header className="mb-5 flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-fg-subtle">{today}</p>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
            {greeting()}
            {firstName ? <>, <span className="text-gradient">{firstName}</span></> : null}
          </h1>
          {data && (
            <p className="mt-1 text-sm text-fg-muted">
              {data.tasks.dueToday + data.tasks.overdue > 0
                ? `You have ${data.tasks.dueToday} task${data.tasks.dueToday === 1 ? '' : 's'} due today${data.tasks.overdue ? ` and ${data.tasks.overdue} overdue` : ''}.`
                : 'Your day is clear. Time to grow the pipeline.'}
            </p>
          )}
        </div>
      </header>

      {isLoading ? (
        <DashboardSkeleton />
      ) : isError || !data ? (
        <Card>
          <EmptyState
            title="Couldn’t load your dashboard"
            description={errorMessage(error, 'Check your connection and try again.')}
            action={<Button onClick={() => refetch()}>Retry</Button>}
          />
        </Card>
      ) : (
        <div className="space-y-4">
          <GettingStartedCard />
          <Stats d={data} currency={currency} />

          <div className="grid gap-4 lg:grid-cols-3">
            <div className="space-y-4 lg:col-span-2">
              {ai && <BriefingCard />}
              <NextActionsCard ai={ai} />
              <TodayTasks tasks={data.todayTasks} />
              <div className="grid gap-4 md:grid-cols-2">
                <Card>
                  <CardHeader title="Revenue" description="Won vs. collected, last 6 months" />
                  <div className="px-2 pb-3">
                    <RevenueChart won={data.revenue.wonByMonth} paid={data.revenue.paidByMonth} currency={currency} />
                  </div>
                </Card>
                <Card>
                  <CardHeader title="Time tracked" description={`${formatDuration(data.time.minutesThisWeek)} this week`} action={<Link to="/time" className="text-xs font-medium text-accent hover:underline">Open</Link>} />
                  <div className="px-2 pb-3">
                    <TimeChart data={data.time.byDay} />
                  </div>
                </Card>
              </div>
            </div>
            <div className="space-y-4">
              <IncomeGoalCard goal={data.goal ?? null} currency={currency} />
              {data.invoices && <ReceivablesCard d={data.invoices} currency={currency} />}
              <Card>
                <CardHeader title="Pipeline by stage" description={`${formatCurrency(data.prospects.pipelineValue, currency)} open`} action={<Link to="/prospects" className="text-xs font-medium text-accent hover:underline">View</Link>} />
                <div className="px-4 pb-4">
                  <PipelineChart data={data.prospects.byStage} currency={currency} />
                </div>
              </Card>
              <Card>
                <CardHeader
                  title="Follow-ups"
                  icon={<CalendarCheck />}
                  description={data.followUps.overdue ? `${data.followUps.overdue} overdue · ${data.followUps.dueToday} today` : `${data.followUps.dueToday} due today`}
                  action={<Link to="/follow-ups" className="text-xs font-medium text-accent hover:underline">All</Link>}
                />
                {data.followUps.upcoming.length === 0 ? (
                  <EmptyState compact title="No follow-ups scheduled" description="Schedule one from a prospect page." />
                ) : (
                  <ul className="space-y-1 px-1.5 pb-2">
                    {data.followUps.upcoming.slice(0, 6).map((f, i) => (
                      <FollowUpRow key={f.id} f={f} index={i} />
                    ))}
                  </ul>
                )}
              </Card>
              <RecentActivity items={data.recentActivity} />
            </div>
          </div>
        </div>
      )}
    </Page>
  )
}
