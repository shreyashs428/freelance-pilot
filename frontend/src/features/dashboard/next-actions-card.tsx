import { AlarmClock, ArrowRight, CalendarClock, CalendarX, Coins, FileText, Flag, ListTodo, Snowflake, Sparkles, Target, Wallet } from 'lucide-react'
import { motion } from 'motion/react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Badge, Card, CardHeader, EmptyState, Skeleton, Tooltip, type BadgeTone } from '@/components/ui'
import { useNextActions } from '@/features/ai/hooks'
import { useChatStore } from '@/features/copilot/chat-store'
import { cn } from '@/lib/utils'
import { useUiStore } from '@/stores/ui'
import type { ChatContext, NextAction, NextActionKind } from '@/types'

const KIND_ICON: Record<NextActionKind, ReactNode> = {
  stop_long_timer: <AlarmClock />,
  chase_invoice: <Wallet />,
  overdue_follow_up: <CalendarX />,
  overdue_task: <ListTodo />,
  send_draft_invoice: <FileText />,
  bill_unbilled_time: <Coins />,
  revive_cold_deal: <Snowflake />,
  project_deadline: <Flag />,
  update_close_date: <CalendarClock />,
}

const PRIORITY: Record<NextAction['priority'], { tone: BadgeTone; label: string; dot: string }> = {
  high: { tone: 'danger', label: 'High', dot: 'bg-rose-500' },
  medium: { tone: 'warning', label: 'Medium', dot: 'bg-amber-500' },
  low: { tone: 'neutral', label: 'Low', dot: 'bg-zinc-400' },
}

function contextFor(a: NextAction): ChatContext {
  const e = a.entity
  if (e && (e.type === 'prospect' || e.type === 'project' || e.type === 'task')) return { page: a.href, entityType: e.type, entityId: e.id }
  return { page: a.href }
}

/** Ranked "what should I do next" list from live data. Works without AI; with AI each item can be handed to the copilot. */
export function NextActionsCard({ ai }: { ai: boolean }) {
  const { data, isLoading, isError } = useNextActions(6)
  const items = data?.items ?? []

  const ask = (a: NextAction) => {
    useUiStore.getState().setCopilot(true)
    void useChatStore.getState().send(a.prompt, contextFor(a))
  }

  return (
    <Card>
      <CardHeader title="Next best actions" icon={<Target />} description="Ranked from your invoices, follow-ups, deals, tasks and time." />
      {isLoading ? (
        <div className="space-y-2 px-4 pb-4 sm:px-5">
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
        </div>
      ) : isError ? (
        <p className="px-5 pb-4 text-xs text-rose-600 dark:text-rose-400">Couldn’t work out your next actions.</p>
      ) : items.length === 0 ? (
        <EmptyState compact title="You’re all caught up" description="Nothing overdue, unbilled or going cold right now." />
      ) : (
        <ol className="space-y-0.5 px-1.5 pb-2" aria-label="Next best actions">
          {items.map((a, i) => {
            const p = PRIORITY[a.priority]
            return (
              <motion.li key={a.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0, transition: { delay: i * 0.04 } }} className="group flex items-start gap-3 rounded-lg px-2.5 py-2 hover:bg-surface-2/60">
                <span className={cn('mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-fg-muted [&_svg]:size-3.5')} aria-hidden="true">
                  {KIND_ICON[a.kind] ?? <Target />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 text-[13px] font-medium text-fg">
                    <Link to={a.href} className="truncate hover:underline">
                      {a.title}
                    </Link>
                    <Badge tone={p.tone} className="shrink-0">
                      {p.label}
                    </Badge>
                  </p>
                  <p className="mt-0.5 line-clamp-2 text-xs text-fg-muted">{a.reason}</p>
                </div>
                <div className="flex shrink-0 items-center gap-0.5 pt-0.5">
                  {ai && (
                    <Tooltip content="Ask Copilot to handle this">
                      <button
                        type="button"
                        onClick={() => ask(a)}
                        aria-label={`Ask Copilot: ${a.title}`}
                        className="flex size-7 items-center justify-center rounded-md text-violet-500 transition-colors hover:bg-accent-soft [&_svg]:size-3.5"
                      >
                        <Sparkles />
                      </button>
                    </Tooltip>
                  )}
                  <Link to={a.href} aria-label={`Open: ${a.title}`} className="flex size-7 items-center justify-center rounded-md text-fg-subtle transition-colors hover:bg-surface-2 hover:text-fg [&_svg]:size-3.5">
                    <ArrowRight />
                  </Link>
                </div>
              </motion.li>
            )
          })}
        </ol>
      )}
    </Card>
  )
}
