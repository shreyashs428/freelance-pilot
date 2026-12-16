import { CalendarClock, AtSign, Mail, MoreHorizontal, Phone, Trash2, Users, MessageCircle } from 'lucide-react'
import { motion } from 'motion/react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Button, CheckCircle, DropdownMenu } from '@/components/ui'
import { useDeleteFollowUp, useUpdateFollowUp } from '@/features/prospects/hooks'
import { useHiddenIds } from '@/lib/undo'
import { CHANNEL_LABELS } from '@/lib/constants'
import { addDays, formatDateTime, formatRelativeTime, startOfWeek } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { FollowUp, FollowUpChannel } from '@/types'

const CHANNEL_ICON: Record<FollowUpChannel, typeof Mail> = { email: Mail, call: Phone, linkedin: AtSign, meeting: Users, other: MessageCircle }

/** Move a timestamp by N days, keeping the time of day (from now if it's already overdue). */
export function rescheduleDate(dueAt: string, days: number, now = new Date()) {
  const base = new Date(dueAt)
  const from = base.getTime() < now.getTime() ? now : base
  const d = new Date(from)
  d.setDate(d.getDate() + days)
  d.setHours(base.getHours(), base.getMinutes(), 0, 0)
  return d.toISOString()
}

/** Monday of next week at the follow-up's own time of day (midnight stays midnight). */
export function nextWeekDate(dueAt: string, now = new Date()) {
  const base = new Date(dueAt)
  const monday = addDays(startOfWeek(now), 7)
  monday.setHours(base.getHours(), base.getMinutes(), 0, 0)
  return monday.toISOString()
}

export function FollowUpRow({ f, showProspect = true, index = 0 }: { f: FollowUp; showProspect?: boolean; index?: number }) {
  const update = useUpdateFollowUp()
  const del = useDeleteFollowUp()
  const hidden = useHiddenIds('follow_up').includes(f.id)
  const Icon = CHANNEL_ICON[f.channel] ?? MessageCircle
  const overdue = !f.done && new Date(f.dueAt).getTime() < Date.now()
  const move = (dueAt: string, label: string) => update.mutate({ id: f.id, patch: { dueAt } }, { onSuccess: () => toast.success(`Rescheduled to ${label}`) })

  if (hidden) return null
  return (
    <motion.li
      layout="position"
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0, transition: { delay: Math.min(index, 10) * 0.03 } }}
      exit={{ opacity: 0, height: 0 }}
      className="group flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-surface-2/70"
    >
      <CheckCircle
        checked={f.done}
        onChange={(done) => update.mutate({ id: f.id, patch: { done } })}
        label={f.done ? `Mark “${f.title}” as not done` : `Mark “${f.title}” as done`}
      />
      <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-2 text-fg-subtle', overdue && 'border-rose-500/30 bg-rose-500/10 text-rose-500')}>
        <Icon className="size-4" aria-label={CHANNEL_LABELS[f.channel]} />
      </span>
      <div className="min-w-0 flex-1">
        <p className={cn('truncate text-[13px] font-medium', f.done && 'text-fg-subtle line-through')}>{f.title}</p>
        <p className="flex flex-wrap items-center gap-x-2 text-[11px] text-fg-subtle">
          {showProspect && (
            <Link to={`/prospects/${f.prospectId}`} className="font-medium text-fg-muted hover:text-accent">
              {f.prospectName}
            </Link>
          )}
          <span className={cn('inline-flex items-center gap-1 tabular', overdue && 'font-medium text-rose-600 dark:text-rose-400')} title={formatDateTime(f.dueAt)}>
            <CalendarClock className="size-3" />
            {f.done ? `Done ${formatRelativeTime(f.completedAt ?? f.dueAt)}` : overdue ? `Overdue · ${formatRelativeTime(f.dueAt)}` : formatRelativeTime(f.dueAt)}
          </span>
        </p>
      </div>
      {!f.done && (
        <div className="hidden items-center gap-1 sm:flex">
          <Button size="xs" variant="ghost" onClick={() => move(rescheduleDate(f.dueAt, 1), 'tomorrow')}>
            +1d
          </Button>
          <Button size="xs" variant="ghost" onClick={() => move(rescheduleDate(f.dueAt, 3), 'in 3 days')}>
            +3d
          </Button>
          <Button size="xs" variant="ghost" onClick={() => move(nextWeekDate(f.dueAt), 'next week')}>
            Next wk
          </Button>
        </div>
      )}
      <DropdownMenu
        label="Follow-up actions"
        items={[
          ...(!f.done
            ? [
                { label: 'Snooze 1 day', icon: <CalendarClock />, onSelect: () => move(rescheduleDate(f.dueAt, 1), 'tomorrow') },
                { label: 'Snooze 3 days', icon: <CalendarClock />, onSelect: () => move(rescheduleDate(f.dueAt, 3), 'in 3 days') },
                { label: 'Next week', icon: <CalendarClock />, onSelect: () => move(nextWeekDate(f.dueAt), 'next week') },
                { type: 'separator' as const },
              ]
            : []),
          { label: 'Delete', icon: <Trash2 />, danger: true, onSelect: () => del(f) },
        ]}
        trigger={(p) => (
          <Button {...p} size="icon-xs" variant="ghost" aria-label={`More actions for ${f.title}`} className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100 sm:aria-expanded:opacity-100">
            <MoreHorizontal />
          </Button>
        )}
      />
    </motion.li>
  )
}
