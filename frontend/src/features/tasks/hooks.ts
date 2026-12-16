import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { api, type ReorderTaskItem } from '@/lib/api'
import { patchListItems, removeListItems, rollback, snapshot, toastError } from '@/lib/optimistic'
import { invalidateScopes } from '@/lib/query-client'
import { qk, SCOPES } from '@/lib/query-keys'
import type { DashboardData, ID, Task, TaskDetail, TaskFilters, TaskInput } from '@/types'

export function useTasks(filters: TaskFilters = {}, opts: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: qk.tasks(filters), queryFn: () => api.tasks.list(filters), enabled: opts.enabled })
}

export function useTask(id: ID | null | undefined) {
  return useQuery({ queryKey: qk.task(id ?? ''), queryFn: () => api.tasks.get(id as ID), enabled: !!id })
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
          onSuccess: () => {
            if (done)
              toast.success('Task completed', {
                description: task.title,
                action: { label: 'Undo', onClick: () => update.mutate({ id: task.id, patch: { status: task.status } }) },
              })
          },
        },
      )
    },
  }
}

export function useDeleteTask() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: ID) => api.tasks.remove(id),
    onMutate: async (id) => {
      const snap = await snapshot(qc, ['tasks'])
      removeListItems(qc, 'tasks', id)
      return { snap }
    },
    onError: (e, _v, ctx) => {
      rollback(qc, ctx?.snap)
      toastError(e, 'Couldn’t delete the task')
    },
    onSuccess: () => toast.success('Task deleted'),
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
