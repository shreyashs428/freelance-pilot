import { AlertCircle, BellRing, CalendarCheck, CalendarDays, CheckCircle2, ChevronDown } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Page, PageHeader } from '@/components/page'
import { buttonClasses, Card, EmptyState, Skeleton } from '@/components/ui'
import { useFollowUps } from '@/features/prospects/hooks'
import { dayDiff } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { FollowUp } from '@/types'
import { FollowUpRow } from './follow-up-row'
import { LoadError } from '@/components/load-error'

type GroupKey = 'overdue' | 'today' | 'upcoming' | 'done'

const GROUPS: { key: GroupKey; title: string; icon: typeof AlertCircle; tone: string }[] = [
  { key: 'overdue', title: 'Overdue', icon: AlertCircle, tone: 'text-rose-500' },
  { key: 'today', title: 'Today', icon: CalendarCheck, tone: 'text-amber-500' },
  { key: 'upcoming', title: 'Upcoming', icon: CalendarDays, tone: 'text-sky-500' },
  { key: 'done', title: 'Done', icon: CheckCircle2, tone: 'text-emerald-500' },
]

/**
 * Overdue = its time has passed (earlier today included, as on the dashboard and in notifications);
 * Today = still ahead today; Upcoming = later days. Pending groups run soonest first.
 */
export function groupFollowUps(list: FollowUp[], now = new Date()): Record<GroupKey, FollowUp[]> {
  const out: Record<GroupKey, FollowUp[]> = { overdue: [], today: [], upcoming: [], done: [] }
  for (const f of list) {
    if (f.done) out.done.push(f)
    else if (new Date(f.dueAt).getTime() < now.getTime()) out.overdue.push(f)
    else if (dayDiff(new Date(f.dueAt), now) === 0) out.today.push(f)
    else out.upcoming.push(f)
  }
  for (const key of ['overdue', 'today', 'upcoming'] as const) out[key].sort((a, b) => a.dueAt.localeCompare(b.dueAt))
  out.done.sort((a, b) => (b.completedAt ?? b.dueAt).localeCompare(a.completedAt ?? a.dueAt))
  return out
}

export default function FollowUpsPage() {
  const all = useFollowUps({ status: 'all' })
  const [doneOpen, setDoneOpen] = useState(false)
  const groups = useMemo(() => groupFollowUps(all.data ?? []), [all.data])
  const pending = groups.overdue.length + groups.today.length + groups.upcoming.length

  return (
    <Page title="Follow-ups">
      <PageHeader
        title="Follow-ups"
        description={all.data ? `${pending} pending · ${groups.overdue.length} overdue` : 'Never let a warm lead go cold.'}
      />
      {all.isLoading ? (
        <div className="space-y-4">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-40 w-full rounded-xl" />
          ))}
        </div>
      ) : all.isError && !all.data ? (
        <LoadError what="your follow-ups" error={all.error} onRetry={() => all.refetch()} />
      ) : pending === 0 && groups.done.length === 0 ? (
        <Card>
          <EmptyState
            icon={<BellRing />}
            title="No follow-ups yet"
            description="Open a prospect and schedule a follow-up. Due ones show up here, on the dashboard and in your notifications."
            action={
              <Link to="/prospects" className={buttonClasses('secondary', 'sm')}>
                Go to prospects
              </Link>
            }
          />
        </Card>
      ) : (
        <div className="space-y-4">
          {pending === 0 && (
            <Card>
              <EmptyState compact icon={<CheckCircle2 />} title="Inbox zero" description="You’re all caught up. Nice." />
            </Card>
          )}
          {GROUPS.map((g) => {
            const items = groups[g.key]
            if (!items.length) return null
            const collapsible = g.key === 'done'
            const open = !collapsible || doneOpen
            const Icon = g.icon
            return (
              <Card key={g.key}>
                <button
                  type="button"
                  disabled={!collapsible}
                  onClick={() => setDoneOpen((o) => !o)}
                  aria-expanded={collapsible ? open : undefined}
                  className="flex w-full items-center gap-2 px-4 py-3 text-left sm:px-5"
                >
                  <Icon className={cn('size-4', g.tone)} />
                  <h2 className="text-sm font-semibold">{g.title}</h2>
                  <span className="rounded-full bg-surface-2 px-1.5 text-[11px] font-medium tabular text-fg-muted">{items.length}</span>
                  {collapsible && <ChevronDown className={cn('ml-auto size-4 text-fg-subtle transition-transform', open && 'rotate-180')} />}
                </button>
                <AnimatePresence initial={false}>
                  {open && (
                    <motion.ul initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden px-2 pb-2 sm:px-3">
                      <AnimatePresence initial={false}>
                        {(g.key === 'done' ? items.slice(0, 30) : items).map((f, i) => (
                          <FollowUpRow key={f.id} f={f} index={i} />
                        ))}
                      </AnimatePresence>
                    </motion.ul>
                  )}
                </AnimatePresence>
              </Card>
            )
          })}
        </div>
      )}
    </Page>
  )
}
