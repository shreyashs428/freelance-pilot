import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { api, type ReorderTaskItem } from '@/lib/api'
import { patchListItems, removeListItems, rollback, snapshot, toastError } from '@/lib/optimistic'
import { invalidateScopes } from '@/lib/query-client'
import { qk, SCOPES } from '@/lib/query-keys'
import { formatDue } from '@/lib/format'
import { deferDelete, UNDO_WINDOW_MS, useHiddenIds, withoutHidden } from '@/lib/undo'
import type { BulkTaskPatch, CalendarView, DashboardData, ID, ProspectDetail, Task, TaskDetail, TaskFilters, TaskInput } from '@/types'
import { useCallback } from 'react'
import type { QueryClient } from '@tanstack/react-query'

export function useTasks(filters: TaskFilters = {}, opts: { enabled?: boolean } = {}) {
  const hidden = useHiddenIds('task')
  const select = useCallback((rows: Task[]) => withoutHidden(rows, hidden), [hidden])
  return useQuery({ queryKey: qk.tasks(filters), queryFn: () => api.tasks.list(filters), enabled: opts.enabled, select })
}

export function useTask(id: ID | null | undefined) {
  const hidden = useHiddenIds('task')
  const select = useCallback(
    (t: TaskDetail): TaskDetail => {
      if (!hidden.length || !t.subtasks?.some((s) => hidden.includes(s.id))) return t
      const subtasks = withoutHidden(t.subtasks, hidden)
      return { ...t, subtasks, subtaskCount: subtasks.length, subtaskDoneCount: subtasks.filter((s) => s.status === 'done').length }
    },
    [hidden],
  )
  return useQuery({ queryKey: qk.task(id ?? ''), queryFn: () => api.tasks.get(id as ID), enabled: !!id, select })
}

/**
 * Takes deleted tasks out of every cached view that lists them (task lists, the dashboard's today list,
 * prospect pages, subtasks of an open task). Run once a delete has gone through, before the rows stop being
 * hidden, so they don't flash back while the refetch is on its way (or stay if it fails).
 */
export function dropTasksFromCache(qc: QueryClient, ids: ID[]) {
  for (const id of ids) removeListItems(qc, 'tasks', id)
  const gone = (t: { id: ID; parentId?: ID | null }) => ids.includes(t.id) || (!!t.parentId && ids.includes(t.parentId))
  qc.setQueryData<DashboardData>(qk.dashboard, (old) => (old?.todayTasks?.some(gone) ? { ...old, todayTasks: old.todayTasks.filter((t) => !gone(t)) } : old))
  qc.setQueriesData<ProspectDetail>({ queryKey: ['prospect'] }, (old) => (old?.tasks?.some(gone) ? { ...old, tasks: old.tasks.filter((t) => !gone(t)) } : old))
  qc.setQueriesData<TaskDetail>({ queryKey: ['task'] }, (old) => {
    if (!old?.subtasks?.some(gone)) return old
    const subtasks = old.subtasks.filter((t) => !gone(t))
    return { ...old, subtasks, subtaskCount: subtasks.length, subtaskDoneCount: subtasks.filter((t) => t.status === 'done').length }
  })
  qc.setQueriesData<CalendarView>({ queryKey: ['calendar'] }, (old) =>
    old?.items?.some((i) => i.type === 'task' && ids.includes(i.entityId)) ? { ...old, items: old.items.filter((i) => !(i.type === 'task' && ids.includes(i.entityId))) } : old,
  )
  for (const id of ids) qc.removeQueries({ queryKey: qk.task(id), exact: true })
}

export function useCreateTask(opts: { silent?: boolean } = {}) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: TaskInput) => api.tasks.create(input),
    onSuccess: (task) => {
      invalidateScopes(qc, SCOPES.tasks)
      if (!opts.silent) toast.success('Task created', { description: task.title })
    },
    onError: (e) => toastError(e, 'Couldn’t create the task'),
  })
}

function applyTaskPatch(t: Task, patch: Partial<TaskInput>): Task {
  const next = { ...t, ...patch } as Task
  if (patch.status) next.completedAt = patch.status === 'done' ? (t.completedAt ?? new Date().toISOString()) : null
  return next
}

/** Optimistic update across every task list, the task detail, and the dashboard. */
export function useUpdateTask(opts: { successMessage?: string } = {}) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, patch }: { id: ID; patch: Partial<TaskInput> }) => api.tasks.update(id, patch),
    onMutate: async ({ id, patch }) => {
      const snap = await snapshot(qc, ['tasks', 'task', 'dashboard', 'project', 'prospect'])
      patchListItems<Task>(qc, 'tasks', id, (t) => applyTaskPatch(t, patch))
      qc.setQueriesData<TaskDetail>({ queryKey: ['task'] }, (old) => {
        if (!old) return old
        if (old.id === id) return { ...applyTaskPatch(old, patch), subtasks: old.subtasks } as TaskDetail
        if (old.subtasks?.some((s) => s.id === id)) {
          const subtasks = old.subtasks.map((s) => (s.id === id ? applyTaskPatch(s, patch) : s))
          return { ...old, subtasks, subtaskDoneCount: subtasks.filter((s) => s.status === 'done').length }
        }
        return old
      })
      qc.setQueryData<DashboardData>(qk.dashboard, (old) =>
        old ? { ...old, todayTasks: old.todayTasks.map((t) => (t.id === id ? applyTaskPatch(t, patch) : t)) } : old,
      )
      // The task list on a prospect's page (ticking a task there should tick at once, like everywhere else).
      qc.setQueriesData<ProspectDetail>({ queryKey: ['prospect'] }, (old) =>
        old?.tasks?.some((t) => t.id === id) ? { ...old, tasks: old.tasks.map((t) => (t.id === id ? applyTaskPatch(t, patch) : t)) } : old,
      )
      return { snap }
    },
    onError: (e, _v, ctx) => {
      rollback(qc, ctx?.snap)
      toastError(e, 'Couldn’t update the task')
    },
    onSuccess: () => {
      if (opts.successMessage) toast.success(opts.successMessage)
    },
    onSettled: () => invalidateScopes(qc, SCOPES.tasks),
  })
}

export function useToggleTaskDone() {
  const update = useUpdateTask()
  return {
    ...update,
    toggle: (task: Pick<Task, 'id' | 'status' | 'title'>) => {
      const done = task.status !== 'done'
      update.mutate(
        { id: task.id, patch: { status: done ? 'done' : 'todo' } },
        {
          onSuccess: (saved) => {
            if (!done) return
            const next = saved.nextOccurrence
            toast.success(next ? 'Done. The next one is scheduled' : 'Task completed', {
              description: next?.dueDate ? `${task.title} · next due ${formatDue(next.dueDate).label.toLowerCase()}` : task.title,
              action: { label: 'Undo', onClick: () => update.mutate({ id: task.id, patch: { status: task.status } }) },
            })
          },
        },
      )
    },
  }
}

/**
 * Undoable delete: the tasks disappear at once, a toast offers Undo for a few seconds, and the
 * API call (one atomic POST /tasks/bulk for several) runs when the window closes.
 */
export function useDeleteTasks() {
  const qc = useQueryClient()
  return useCallback(
    (ids: ID[], label?: string) => {
      if (!ids.length) return
      const handle = deferDelete({
        kind: 'task',
        ids,
        commit: (list, o) => (list.length === 1 ? api.tasks.remove(list[0], o) : api.tasks.bulk(list, 'delete', undefined, o)),
        onCommitted: () => {
          dropTasksFromCache(qc, ids)
          invalidateScopes(qc, SCOPES.tasks)
        },
        onFailed: (e) => toastError(e, ids.length === 1 ? 'Couldn’t delete the task' : 'Couldn’t delete the tasks'),
      })
      toast(label ?? (ids.length === 1 ? 'Task deleted' : `${ids.length} tasks deleted`), {
        duration: UNDO_WINDOW_MS,
        action: { label: 'Undo', onClick: () => handle.undo() },
      })
    },
    [qc],
  )
}

/** Same patch for many tasks in one transaction (POST /tasks/bulk), optimistic in every list. */
export function useBulkUpdateTasks() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ ids, patch }: { ids: ID[]; patch: BulkTaskPatch; label?: string }) => api.tasks.bulk(ids, 'update', patch),
    onMutate: async ({ ids, patch }) => {
      const snap = await snapshot(qc, ['tasks', 'dashboard'])
      const { addTags, ...rest } = patch
      for (const id of ids)
        patchListItems<Task>(qc, 'tasks', id, (t) => {
          const next = applyTaskPatch(t, rest as Partial<TaskInput>)
          return addTags?.length ? { ...next, tags: [...new Set([...t.tags, ...addTags])] } : next
        })
      return { snap }
    },
    onError: (e, _v, ctx) => {
      rollback(qc, ctx?.snap)
      toastError(e, 'Couldn’t update the tasks')
    },
    onSuccess: (res, { label }) => {
      const n = res.updated
      const extra = res.spawned ? ` · ${res.spawned} repeating ${res.spawned === 1 ? 'task' : 'tasks'} rescheduled` : ''
      toast.success(`${label ?? 'Updated'} ${n} ${n === 1 ? 'task' : 'tasks'}${extra}`)
    },
    onSettled: () => invalidateScopes(qc, SCOPES.tasks),
  })
}

/**
 * Persist a new board order. `next` is the full optimistic list for `filters`' cache entry;
 * `items` are the changed rows sent to POST /tasks/reorder.
 */
export function useReorderTasks(filters: TaskFilters) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ items }: { items: ReorderTaskItem[]; next: Task[] }) => api.tasks.reorder(items),
    onMutate: async ({ next }) => {
      const snap = await snapshot(qc, ['tasks'])
      qc.setQueryData(qk.tasks(filters), next)
      return { snap }
    },
    onError: (e, _v, ctx) => {
      rollback(qc, ctx?.snap)
      toastError(e, 'Couldn’t save the new order — changes were reverted')
    },
    onSettled: () => invalidateScopes(qc, SCOPES.tasks),
  })
}
