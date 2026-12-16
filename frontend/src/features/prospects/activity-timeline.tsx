import { ArrowRightLeft, FileSignature, Mail, MessageSquare, Phone, StickyNote, Users } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useRef, useState, type FormEvent } from 'react'
import { Button, EmptyState, Textarea } from '@/components/ui'
import { ACTIVITY_LABELS } from '@/lib/constants'
import { formatDateTime, formatRelativeTime } from '@/lib/format'
import { cn, isComposingKey } from '@/lib/utils'
import type { Activity, ActivityType, ID } from '@/types'
import { useAddActivity } from './hooks'

export const ACTIVITY_ICON: Record<ActivityType, typeof Mail> = {
  note: StickyNote,
  call: Phone,
  email: Mail,
  meeting: Users,
  proposal: FileSignature,
  stage_change: ArrowRightLeft,
}

export const ICON_TONE: Record<ActivityType, string> = {
  note: 'bg-zinc-500/12 text-fg-muted',
  call: 'bg-sky-500/12 text-sky-600 dark:text-sky-400',
  email: 'bg-indigo-500/12 text-indigo-600 dark:text-indigo-300',
  meeting: 'bg-amber-500/12 text-amber-600 dark:text-amber-400',
  proposal: 'bg-violet-500/12 text-violet-600 dark:text-violet-300',
  stage_change: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400',
}

const COMPOSER_TYPES: ActivityType[] = ['note', 'call', 'email', 'meeting', 'proposal']

export function ActivityComposer({ prospectId }: { prospectId: ID }) {
  const [type, setType] = useState<ActivityType>('note')
  const [content, setContent] = useState('')
  const add = useAddActivity(prospectId)
  // Ctrl/⌘+Enter bypasses the (disabled while saving) button, so guard against logging the same text twice.
  const inFlight = useRef(false)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!content.trim() || inFlight.current) return
    inFlight.current = true
    add.mutate(
      { type, content: content.trim() },
      {
        onSuccess: () => setContent(''),
        onSettled: () => {
          inFlight.current = false
        },
      },
    )
  }
  return (
    <form onSubmit={submit} className="rounded-xl border border-border bg-surface-2/40 p-2 focus-within:border-accent/50">
      <div className="mb-2 flex flex-wrap gap-1" role="radiogroup" aria-label="Activity type">
        {COMPOSER_TYPES.map((t) => {
          const Icon = ACTIVITY_ICON[t]
          return (
            <button
              key={t}
              type="button"
              role="radio"
              aria-checked={type === t}
              onClick={() => setType(t)}
              className={cn(
                'inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors',
                type === t ? 'bg-surface text-fg shadow-soft ring-1 ring-border' : 'text-fg-subtle hover:text-fg',
              )}
            >
              <Icon className="size-3.5" /> {ACTIVITY_LABELS[t]}
            </button>
          )
        })}
      </div>
      <Textarea
        value={content}
        onChange={(e) => setContent(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !isComposingKey(e)) submit(e)
        }}
        placeholder={type === 'note' ? 'Write a note…' : `What happened on this ${ACTIVITY_LABELS[type].toLowerCase()}?`}
        aria-label="Activity details"
        autoGrow
        rows={2}
        className="min-h-16 border-0 bg-transparent shadow-none focus:ring-0"
      />
      <div className="flex items-center justify-between gap-2 px-1 pt-1">
        <span className="hidden text-[11px] text-fg-subtle sm:inline">Ctrl/⌘ + Enter to log</span>
        <Button type="submit" size="sm" variant="primary" loading={add.isPending} disabled={!content.trim()} className="ml-auto">
          Log {ACTIVITY_LABELS[type].toLowerCase()}
        </Button>
      </div>
    </form>
  )
}

export function ActivityTimeline({ activities }: { activities: Activity[] }) {
  if (!activities.length) return <EmptyState compact icon={<MessageSquare />} title="No activity yet" description="Log calls, emails and notes to build a history." />
  return (
    <ol className="relative space-y-4 pl-1" aria-label="Activity timeline">
      <span className="absolute bottom-2 left-[17px] top-2 w-px bg-border" aria-hidden="true" />
      <AnimatePresence initial={false}>
        {activities.map((a, i) => {
          const Icon = ACTIVITY_ICON[a.type] ?? StickyNote
          return (
            <motion.li key={a.id} layout="position" initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0, transition: { delay: Math.min(i, 10) * 0.03 } }} className="relative flex gap-3">
              <span className={cn('relative z-10 flex size-8 shrink-0 items-center justify-center rounded-full ring-4 ring-surface', ICON_TONE[a.type])}>
                <Icon className="size-3.5" />
              </span>
              <div className="min-w-0 flex-1 pt-1">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-[13px] font-medium">{ACTIVITY_LABELS[a.type]}</span>
                  <time dateTime={a.occurredAt} title={formatDateTime(a.occurredAt)} className="text-[11px] text-fg-subtle">
                    {formatRelativeTime(a.occurredAt)}
                  </time>
                </div>
                <p className="mt-0.5 whitespace-pre-wrap text-[13px] leading-relaxed text-fg-muted">{a.content}</p>
              </div>
            </motion.li>
          )
        })}
      </AnimatePresence>
    </ol>
  )
}
