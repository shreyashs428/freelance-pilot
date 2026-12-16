import { Clock, FolderKanban, ListTree, Repeat, UserRound } from 'lucide-react'
import { CheckCircle, Tag } from '@/components/ui'
import { formatDuration } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { Task } from '@/types'
import { useToggleTaskDone } from './hooks'
import { DueLabel, PriorityBadge } from './task-badges'

export function TaskCard({ task, overlay }: { task: Task; overlay?: boolean }) {
  const toggle = useToggleTaskDone()
  const done = task.status === 'done'
  return (
    <article
      className={cn(
        'group relative cursor-grab rounded-xl border border-border bg-surface p-3 shadow-soft transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-px hover:border-accent/30 hover:shadow-glow active:cursor-grabbing motion-reduce:hover:translate-y-0',
        overlay && 'border-accent/40 shadow-pop',
      )}
    >
      <div className="flex items-start gap-2.5">
        <CheckCircle checked={done} onChange={() => toggle.toggle(task)} label={done ? `Mark “${task.title}” as not done` : `Complete “${task.title}”`} className="mt-0.5" />
        <div className="min-w-0 flex-1">
          <p className={cn('text-[13px] font-medium leading-snug text-fg', done && 'text-fg-subtle line-through decoration-fg-subtle/50')}>{task.title}</p>
          {(task.projectName || task.prospectName) && (
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-fg-subtle">
              {task.projectName && (
                <span className="inline-flex min-w-0 items-center gap-1">
                  <FolderKanban className="size-3 shrink-0" />
                  <span className="truncate">{task.projectName}</span>
                </span>
              )}
              {task.prospectName && (
                <span className="inline-flex min-w-0 items-center gap-1">
                  <UserRound className="size-3 shrink-0" />
                  <span className="truncate">{task.prospectName}</span>
                </span>
              )}
            </div>
          )}
        </div>
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 pl-7">
        <PriorityBadge priority={task.priority} compact={task.priority === 'low' || task.priority === 'medium'} />
        <DueLabel date={task.dueDate} done={done} />
        {task.recurrenceLabel && (
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-accent" title={task.recurrenceLabel}>
            <Repeat className="size-3" aria-hidden="true" />
            <span className="sr-only">Repeats: </span>
            <span className="max-w-24 truncate">{task.recurrenceLabel}</span>
          </span>
        )}
        {task.subtaskCount > 0 && (
          <span className="inline-flex items-center gap-1 text-[11px] font-medium tabular text-fg-subtle">
            <ListTree className="size-3" />
            {task.subtaskDoneCount}/{task.subtaskCount}
          </span>
        )}
        {task.trackedMinutes > 0 && (
          <span className="inline-flex items-center gap-1 text-[11px] tabular text-fg-subtle">
            <Clock className="size-3" />
            {formatDuration(task.trackedMinutes)}
          </span>
        )}
        {task.tags.slice(0, 2).map((t) => (
          <Tag key={t}>{t}</Tag>
        ))}
      </div>
      {task.subtaskCount > 0 && (
        <div className="ml-7 mt-2 h-1 overflow-hidden rounded-full bg-surface-3">
          <div className="h-full rounded-full bg-emerald-500 transition-[width] duration-500" style={{ width: `${(task.subtaskDoneCount / task.subtaskCount) * 100}%` }} />
        </div>
      )}
    </article>
  )
}
