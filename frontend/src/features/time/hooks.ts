import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { formatDuration } from '@/lib/format'
import { toastError } from '@/lib/optimistic'
import { invalidateScopes } from '@/lib/query-client'
import { qk, SCOPES } from '@/lib/query-keys'
import type { ID, StartTimerInput, TimeEntry, TimeEntryFilters, TimeEntryInput } from '@/types'

export function useRunningTimer() {
  return useQuery({ queryKey: qk.timer, queryFn: () => api.time.running(), staleTime: 15_000, refetchInterval: 60_000 })
}

export function useTimeEntries(filters: TimeEntryFilters = {}) {
  return useQuery({ queryKey: qk.timeEntries(filters), queryFn: () => api.time.list(filters) })
}

export function useStartTimer() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: StartTimerInput) => api.time.start(input),
    onMutate: async (input) => {
      await qc.cancelQueries({ queryKey: qk.timer })
      const prev = qc.getQueryData<TimeEntry | null>(qk.timer)
      const optimistic: TimeEntry = {
        id: 'optimistic',
        description: input.description ?? null,
        taskId: input.taskId ?? null,
        taskTitle: null,
        projectId: input.projectId ?? null,
        projectName: null,
        startedAt: new Date().toISOString(),
        endedAt: null,
        minutes: 0,
        billable: input.billable ?? true,
        invoiceId: null,
        invoiceNumber: null,
        createdAt: new Date().toISOString(),
      }
      qc.setQueryData(qk.timer, optimistic)
      return { prev }
    },
    onSuccess: (entry) => {
      qc.setQueryData(qk.timer, entry)
      toast.success('Timer started', { description: entry.taskTitle ?? entry.description ?? entry.projectName ?? undefined })
    },
    onError: (e, _v, ctx) => {
      qc.setQueryData(qk.timer, ctx?.prev ?? null)
      toastError(e, 'Couldn’t start the timer')
    },
    onSettled: () => invalidateScopes(qc, SCOPES.time),
  })
}

export function useStopTimer() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => api.time.stop(),
    onMutate: async () => {
      await qc.cancelQueries({ queryKey: qk.timer })
      const prev = qc.getQueryData<TimeEntry | null>(qk.timer)
      qc.setQueryData(qk.timer, null)
      return { prev }
    },
    onSuccess: (entry) => {
      toast.success('Timer stopped', { description: entry ? `${formatDuration(entry.minutes)} logged` : undefined })
    },
    onError: (e, _v, ctx) => {
      qc.setQueryData(qk.timer, ctx?.prev ?? null)
      toastError(e, 'Couldn’t stop the timer')
    },
    onSettled: () => invalidateScopes(qc, SCOPES.time),
  })
}

export function useCreateTimeEntry() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: TimeEntryInput) => api.time.create(input),
    onSuccess: (e) => {
      invalidateScopes(qc, SCOPES.time)
      toast.success('Time logged', { description: formatDuration(e.minutes) })
    },
    onError: (e) => toastError(e, 'Couldn’t log time'),
  })
}

export function useUpdateTimeEntry() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, patch }: { id: ID; patch: Partial<TimeEntryInput> }) => api.time.update(id, patch),
    onSuccess: () => invalidateScopes(qc, SCOPES.time),
    onError: (e) => toastError(e, 'Couldn’t update the entry'),
  })
}

export function useDeleteTimeEntry() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: ID) => api.time.remove(id),
    onSuccess: () => {
      invalidateScopes(qc, SCOPES.time)
      toast.success('Entry deleted')
    },
    onError: (e) => toastError(e, 'Couldn’t delete the entry'),
  })
}
