import { Plus } from 'lucide-react'
import { useCallback } from 'react'
import { toast } from 'sonner'
import { Kanban, movedPositions, type KanbanMove } from '@/components/kanban'
import { Button, Skeleton } from '@/components/ui'
import { STATUS_META } from '@/lib/constants'
import { formatDuration } from '@/lib/format'
import { useUiStore } from '@/stores/ui'
import { TASK_STATUSES, type Task, type TaskFilters, type TaskStatus } from '@/types'
import { useReorderTasks } from './hooks'
import { TaskCard } from './task-card'

const COLUMNS = TASK_STATUSES.map((s) => ({ id: s, title: STATUS_META[s].label, dot: STATUS_META[s].dot }))

export function TaskBoard({ tasks, filters, loading }: { tasks: Task[]; filters: TaskFilters; loading?: boolean }) {
  const reorder = useReorderTasks(filters)
  const openTask = useUiStore((s) => s.openTask)
  const openCreate = useUiStore((s) => s.openCreate)
  const getColumn = useCallback((t: Task) => t.status, [])

  const onMove = ({ item, from, to, next }: KanbanMove<Task, TaskStatus>) => {
    const byId = new Map(tasks.map((t) => [t.id, t]))
    const now = new Date().toISOString()
    const changed = movedPositions(next, to, item.id, (id) => byId.get(id)?.position ?? 0)
    const nextTasks: Task[] = TASK_STATUSES.flatMap((status) =>
      (next[status] ?? []).map((id) => {
        const t = byId.get(id)!
        const completedAt = status === 'done' ? (t.completedAt ?? now) : null
        return { ...t, status, position: changed.get(id) ?? t.position, completedAt }
      }),
    )
    const items = [...changed].map(([id, position]) => ({ id, status: to, position }))
    reorder.mutate(
      { items, next: nextTasks },
      {
        onSuccess: () => {
          if (to === 'done' && from !== 'done') toast.success('Task completed', { description: item.title })
        },
      },
    )
  }

  if (loading) {
    return (
      <div className="flex gap-3 overflow-hidden">
        {COLUMNS.map((c) => (
          <div key={c.id} className="w-72 shrink-0 space-y-2 rounded-2xl border border-border bg-surface-2/60 p-3">
            <Skeleton className="h-4 w-24" />
            {Array.from({ length: 3 }, (_, i) => (
              <Skeleton key={i} className="h-20 w-full rounded-xl" />
            ))}
          </div>
        ))}
      </div>
    )
  }

  return (
    <Kanban
      ariaLabel="Task board"
      columns={COLUMNS}
      items={tasks}
      getColumn={getColumn}
      getItemLabel={(t) => t.title}
      onMove={onMove}
      onOpen={(t) => openTask(t.id)}
      renderCard={(t, { overlay }) => <TaskCard task={t} overlay={overlay} />}
      columnMeta={(_c, items) => {
        const est = items.reduce((s, t) => s + (t.estimateMinutes ?? 0), 0)
        return est ? `${formatDuration(est)} estimated` : null
      }}
      columnAction={(c) => (
        <Button variant="ghost" size="icon-xs" aria-label={`Add task to ${STATUS_META[c].label}`} onClick={() => openCreate('task', { status: c })}>
          <Plus />
        </Button>
      )}
    />
  )
}
