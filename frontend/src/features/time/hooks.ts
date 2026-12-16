import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import { deferDelete, UNDO_WINDOW_MS, useHiddenIds, withoutHidden } from '@/lib/undo'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { formatDuration } from '@/lib/format'
import { removeListItems, toastError } from '@/lib/optimistic'
import { invalidateScopes } from '@/lib/query-client'
import { qk, SCOPES } from '@/lib/query-keys'
import type { ID, StartTimerInput, TimeEntry, TimeEntryFilters, TimeEntryInput } from '@/types'

export function useRunningTimer() {
  return useQuery({ queryKey: qk.timer, queryFn: () => api.time.running(), staleTime: 15_000, refetchInterval: 60_000 })
}

export function useTimeEntries(filters: TimeEntryFilters = {}) {
  const hidden = useHiddenIds('time_entry')
  const select = useCallback((rows: TimeEntry[]) => withoutHidden(rows, hidden), [hidden])
  return useQuery({ queryKey: qk.timeEntries(filters), queryFn: () => api.time.list(filters), select })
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
    /**
     * `endedAt` (optional) closes the entry at an earlier moment than now, e.g. when a focus round ended while
     * the app was closed: the entry is stopped, then its end moved back to when the round really ended.
     */
    mutationFn: async (vars: { endedAt?: string } | void) => {
      const entry = await api.time.stop()
      const endedAt = vars?.endedAt
      if (!entry || !endedAt || !entry.endedAt) return entry
      const at = Date.parse(endedAt)
      // Within a minute of now is close enough (and saves a request when the round ended on screen).
      if (!(at > Date.parse(entry.startedAt) && Date.parse(entry.endedAt) - at > 60_000)) return entry
      try {
        return await api.time.update(entry.id, { endedAt })
      } catch {
        return entry
      }
    },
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

/** Undoable delete (see lib/undo.ts). */
export function useDeleteTimeEntry() {
  const qc = useQueryClient()
  return useCallback(
    (e: Pick<TimeEntry, 'id' | 'minutes'>) => {
      const handle = deferDelete({
        kind: 'time_entry',
        ids: [e.id],
        commit: ([id], o) => api.time.remove(id, o),
        onCommitted: () => {
          // Out of the cached lists before the row stops being hidden, so it doesn't flash back until the refetch lands.
          removeListItems(qc, 'time-entries', e.id)
          invalidateScopes(qc, SCOPES.time)
        },
        onFailed: (err) => toastError(err, 'Couldn’t delete the entry'),
      })
      toast(`Deleted ${formatDuration(e.minutes)} entry`, { duration: UNDO_WINDOW_MS, action: { label: 'Undo', onClick: () => handle.undo() } })
    },
    [qc],
  )
}
