import { ArrowRight, Calendar, Clock, ExternalLink, FolderKanban, Play, Plus, Repeat, Sparkles, Square, Timer, Trash2, UserRound } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button, CheckCircle, Drawer, Field, Input, ProgressBar, Select, Skeleton, Textarea, Tooltip } from '@/components/ui'
import { TagInput } from '@/components/tag-input'
import { useAiEnabled, useBreakdownTask } from '@/features/ai/hooks'
import { useProjects } from '@/features/projects/hooks'
import { useProspects } from '@/features/prospects/hooks'
import { useRunningTimer, useStartTimer, useStopTimer } from '@/features/time/hooks'
import { PRIORITY_META, STATUS_META } from '@/lib/constants'
import { formatDue, formatDuration, formatRelativeTime } from '@/lib/format'
import { cn, isComposingKey } from '@/lib/utils'
import { useUiStore } from '@/stores/ui'
import { TASK_PRIORITIES, TASK_STATUSES, type TaskDetail, type TaskInput, type TaskPriority, type TaskStatus } from '@/types'
import { useFocusStore } from '@/features/focus/focus-store'
import { useCreateTask, useDeleteTasks, useTask, useToggleTaskDone, useUpdateTask } from './hooks'
import { parseEstimate } from './estimate'
import { RecurrencePicker } from './recurrence-picker'

export function TaskDrawer() {
  const taskId = useUiStore((s) => s.taskId)
  const close = useUiStore((s) => s.closeTask)
  const task = useTask(taskId)
  return (
    <Drawer
      open={!!taskId}
      onClose={close}
      ariaLabel="Task details"
      title={task.data ? <span className="text-sm font-medium text-fg-subtle">Task</span> : 'Task'}
      className="max-w-xl"
    >
      {task.isLoading && (
        <div className="space-y-4 p-5">
          <Skeleton className="h-7 w-3/4" />
          <Skeleton className="h-20 w-full" />
          <div className="grid grid-cols-2 gap-3">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-9" />
            ))}
          </div>
        </div>
      )}
      {task.isError && <p className="p-5 text-sm text-rose-600 dark:text-rose-400">This task couldn’t be loaded. It may have been deleted.</p>}
      {task.data && <TaskDetailBody key={task.data.id} task={task.data} onClose={close} />}
    </Drawer>
  )
}

function TaskDetailBody({ task, onClose }: { task: TaskDetail; onClose: () => void }) {
  const update = useUpdateTask()
  const deleteTasks = useDeleteTasks()
  const startFocus = useFocusStore((s) => s.start)
  const toggle = useToggleTaskDone()
  const createSub = useCreateTask({ silent: true })
  const projects = useProjects()
  const prospects = useProspects()
  const ai = useAiEnabled()
  const breakdown = useBreakdownTask()
  const { data: running } = useRunningTimer()
  const start = useStartTimer()
  const stop = useStopTimer()
  const openTask = useUiStore((s) => s.openTask)

  const [title, setTitle] = useState(task.title)
  const [description, setDescription] = useState(task.description ?? '')
  const [estimateText, setEstimateText] = useState(task.estimateMinutes != null ? String(task.estimateMinutes) : '')
  const [estimateError, setEstimateError] = useState<string | null>(null)
  const [newSub, setNewSub] = useState('')

  const save = (patch: Partial<TaskInput>) => update.mutate({ id: task.id, patch })

  // Text fields are saved on blur, and whatever is still unsaved is flushed when the drawer closes or
  // switches task (Escape, the close button, a link): closing must never depend on a blur event firing.
  const sent = useRef<{ title?: string; description?: string | null; estimate?: number | null }>({})
  const commitTitle = () => {
    const t = title.trim()
    if (!t) return setTitle(task.title)
    if (t !== task.title && t !== sent.current.title) {
      sent.current.title = t
      save({ title: t })
    }
  }
  const commitDescription = () => {
    const d = description.trim() ? description : null
    if (d !== (task.description ?? null) && d !== sent.current.description) {
      sent.current.description = d
      save({ description: d })
    }
  }
  const commitEstimate = () => {
    const parsed = parseEstimate(estimateText)
    setEstimateError(parsed.ok ? null : parsed.error)
    if (parsed.ok && parsed.value !== (task.estimateMinutes ?? null) && parsed.value !== sent.current.estimate) {
      sent.current.estimate = parsed.value
      save({ estimateMinutes: parsed.value })
    }
  }
  const flush = useRef(() => {})
  useLayoutEffect(() => {
    flush.current = () => {
      commitTitle()
      commitDescription()
      if (parseEstimate(estimateText).ok) commitEstimate()
    }
  })
  useEffect(() => () => flush.current(), [])
  const timerOnThis = running?.taskId === task.id
  const subtasks = task.subtasks ?? []
  const doneSubs = subtasks.filter((s) => s.status === 'done').length
  const estimate = task.estimateMinutes ?? 0

  return (
    <div className="flex flex-col gap-6 p-5">
      <div className="flex items-start gap-3">
        <CheckCircle checked={task.status === 'done'} onChange={() => toggle.toggle(task)} label={task.status === 'done' ? 'Mark as not done' : 'Complete task'} className="mt-2" />
        <textarea
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={commitTitle}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !isComposingKey(e)) {
              e.preventDefault()
              e.currentTarget.blur()
            }
          }}
          rows={1}
          maxLength={300}
          aria-label="Task title"
          className={cn(
            'w-full resize-none rounded-lg bg-transparent px-1 py-1 text-lg font-semibold leading-snug tracking-tight outline-none transition-colors hover:bg-surface-2 focus:bg-surface-2 [field-sizing:content]',
            task.status === 'done' && 'text-fg-subtle line-through',
          )}
        />
      </div>

      <div className="flex flex-wrap gap-2">
        {timerOnThis ? (
          <Button size="sm" variant="danger" leftIcon={<Square />} onClick={() => stop.mutate()} loading={stop.isPending}>
            Stop timer
          </Button>
        ) : (
          <Button size="sm" variant="secondary" leftIcon={<Play />} onClick={() => start.mutate({ taskId: task.id, projectId: task.projectId, billable: true })} loading={start.isPending}>
            Start timer
          </Button>
        )}
        {ai && (
          <Button size="sm" variant="subtle" leftIcon={<Sparkles />} onClick={() => breakdown.mutate(task.id)} loading={breakdown.isPending}>
            Break down with AI
          </Button>
        )}
        {task.status !== 'done' && (
          <Button size="sm" variant="ghost" leftIcon={<Timer />} onClick={() => startFocus({ taskId: task.id, title: task.title, projectId: task.projectId })}>
            Focus
          </Button>
        )}
        <Tooltip content="Delete task (you can undo)">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Delete task"
            className="ml-auto text-fg-subtle hover:text-rose-500"
            onClick={() => {
              onClose()
              deleteTasks([task.id], `Deleted “${task.title}”`)
            }}
          >
            <Trash2 />
          </Button>
        </Tooltip>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Status">
          <Select value={task.status} onChange={(e) => save({ status: e.target.value as TaskStatus })} options={TASK_STATUSES.map((s) => ({ value: s, label: STATUS_META[s].label }))} />
        </Field>
        <Field label="Priority">
          <Select value={task.priority} onChange={(e) => save({ priority: e.target.value as TaskPriority })} options={TASK_PRIORITIES.map((p) => ({ value: p, label: PRIORITY_META[p].label }))} />
        </Field>
        <Field label="Due date">
          <Input type="date" defaultValue={task.dueDate ?? ''} onChange={(e) => save({ dueDate: e.target.value || null })} />
        </Field>
        <Field label="Estimate (minutes)" error={estimateError}>
          <Input type="number" min={0} max={100000} step={15} inputMode="numeric" value={estimateText} onChange={(e) => setEstimateText(e.target.value)} onBlur={commitEstimate} />
        </Field>
        <Field label="Project">
          <Select value={task.projectId ?? ''} onChange={(e) => save({ projectId: e.target.value || null })} placeholder="No project" options={(projects.data ?? []).map((p) => ({ value: p.id, label: p.name }))} />
        </Field>
        <Field label="Prospect">
          <Select value={task.prospectId ?? ''} onChange={(e) => save({ prospectId: e.target.value || null })} placeholder="No prospect" options={(prospects.data ?? []).map((p) => ({ value: p.id, label: p.name }))} />
        </Field>
        {!task.parentId && (
          <Field label="Repeat" className="sm:col-span-2">
            <RecurrencePicker value={task.recurrence} dueDate={task.dueDate} onChange={(recurrence) => save({ recurrence })} />
          </Field>
        )}
        <Field label="Tags" className="sm:col-span-2">
          <TagInput value={task.tags} onChange={(tags) => save({ tags })} />
        </Field>
      </div>

      {task.nextOccurrence && (
        <button
          type="button"
          onClick={() => openTask(task.nextOccurrence!.id)}
          className="flex items-center gap-2 rounded-lg border border-accent/30 bg-accent-soft px-3 py-2 text-left text-[13px] text-accent transition-colors hover:bg-accent/15"
        >
          <Repeat className="size-4 shrink-0" />
          <span className="flex-1">
            Next occurrence {task.nextOccurrence.dueDate ? `due ${formatDue(task.nextOccurrence.dueDate).label.toLowerCase()}` : 'created'}
          </span>
          <ArrowRight className="size-4" />
        </button>
      )}

      <Field label="Description">
        <Textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          onBlur={commitDescription}
          maxLength={20000}
          placeholder="Add more detail…"
          autoGrow
          rows={4}
        />
      </Field>

      <section aria-labelledby="subtasks-h">
        <div className="mb-2 flex items-center justify-between">
          <h3 id="subtasks-h" className="text-[13px] font-semibold">
            Subtasks {subtasks.length > 0 && <span className="font-normal tabular text-fg-subtle">· {doneSubs}/{subtasks.length}</span>}
          </h3>
        </div>
        {subtasks.length > 0 && <ProgressBar value={(doneSubs / subtasks.length) * 100} className="mb-3" label="Subtask progress" barClassName="bg-emerald-500 bg-none" />}
        <ul className="space-y-1">
          <AnimatePresence initial={false}>
            {subtasks.map((s) => (
              <motion.li key={s.id} layout initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="group flex items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-surface-2">
                <CheckCircle size="sm" checked={s.status === 'done'} onChange={() => toggle.toggle(s)} label={`Complete subtask ${s.title}`} />
                <button type="button" onClick={() => openTask(s.id)} className={cn('min-w-0 flex-1 truncate text-left text-[13px]', s.status === 'done' && 'text-fg-subtle line-through')}>
                  {s.title}
                </button>
                {s.estimateMinutes ? <span className="text-[11px] tabular text-fg-subtle">{formatDuration(s.estimateMinutes)}</span> : null}
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
        <form
          className="mt-2 flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (!newSub.trim()) return
            createSub.mutate({ title: newSub.trim(), parentId: task.id, projectId: task.projectId, prospectId: task.prospectId }, { onSuccess: () => setNewSub('') })
          }}
        >
          <Input inputSize="sm" value={newSub} onChange={(e) => setNewSub(e.target.value)} placeholder="Add a subtask…" aria-label="New subtask title" leftIcon={<Plus />} className="flex-1" />
          <Button type="submit" size="sm" variant="secondary" loading={createSub.isPending} disabled={!newSub.trim()}>
            Add
          </Button>
        </form>
      </section>

      <section className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-surface-2/50 p-3 text-[13px]">
        <div>
          <div className="flex items-center gap-1.5 text-xs text-fg-subtle">
            <Clock className="size-3.5" /> Time tracked
          </div>
          <div className="mt-1 font-semibold tabular">
            {formatDuration(task.trackedMinutes)}
            {estimate > 0 && <span className="font-normal text-fg-subtle"> / {formatDuration(estimate)}</span>}
          </div>
          {estimate > 0 && <ProgressBar value={(task.trackedMinutes / estimate) * 100} className="mt-2" label="Time vs estimate" />}
        </div>
        <div className="space-y-1.5">
          {task.projectId && (
            <Link to={`/projects/${task.projectId}`} onClick={onClose} className="flex items-center gap-1.5 text-fg-muted hover:text-accent">
              <FolderKanban className="size-3.5" /> <span className="truncate">{task.projectName}</span> <ExternalLink className="size-3" />
            </Link>
          )}
          {task.prospectId && (
            <Link to={`/prospects/${task.prospectId}`} onClick={onClose} className="flex items-center gap-1.5 text-fg-muted hover:text-accent">
              <UserRound className="size-3.5" /> <span className="truncate">{task.prospectName}</span> <ExternalLink className="size-3" />
            </Link>
          )}
          <div className="flex items-center gap-1.5 text-xs text-fg-subtle">
            <Calendar className="size-3.5" /> Created {formatRelativeTime(task.createdAt)}
          </div>
        </div>
      </section>

    </div>
  )
}
