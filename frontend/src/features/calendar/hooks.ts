import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { formatShortDate } from '@/lib/format'
import { toastError } from '@/lib/optimistic'
import { useHiddenIds } from '@/lib/undo'
import { invalidateScopes } from '@/lib/query-client'
import { qk, SCOPES } from '@/lib/query-keys'
import type { CalendarItem, CalendarView, ISODate } from '@/types'
import { moveItem } from './calendar-math'

export function useCalendar(from: ISODate, to: ISODate) {
  // Tasks and follow-ups deleted from here wait out their undo window hidden, like in their own lists.
  const hiddenTasks = useHiddenIds('task')
  const hiddenFollowUps = useHiddenIds('follow_up')
  const select = useCallback(
    (v: CalendarView): CalendarView => {
      if (!hiddenTasks.length && !hiddenFollowUps.length) return v
      const gone = (i: CalendarItem) => (i.type === 'task' && hiddenTasks.includes(i.entityId)) || (i.type === 'follow_up' && hiddenFollowUps.includes(i.entityId))
      return v.items.some(gone) ? { ...v, items: v.items.filter((i) => !gone(i)) } : v
    },
    [hiddenTasks, hiddenFollowUps],
  )
  return useQuery({ queryKey: qk.calendar(from, to), queryFn: () => api.calendar.range(from, to), placeholderData: keepPreviousData, select })
}

/** Drag-and-drop reschedule: optimistic in every cached range, with an Undo toast. */
export function useReschedule() {
  const qc = useQueryClient()
  const mutation = useMutation({
    mutationFn: ({ item, date }: { item: CalendarItem; date: ISODate; silent?: boolean }) => api.calendar.reschedule({ type: item.type, id: item.entityId, date }),
    onMutate: async ({ item, date }) => {
      await qc.cancelQueries({ queryKey: ['calendar'] })
      const prev = qc.getQueriesData<CalendarView>({ queryKey: ['calendar'] })
      qc.setQueriesData<CalendarView>({ queryKey: ['calendar'] }, (old) => (old ? { ...old, items: moveItem(old.items, item.id, date, old.today) } : old))
      return { prev }
    },
    onError: (e, _v, ctx) => {
      for (const [key, data] of ctx?.prev ?? []) qc.setQueryData(key, data)
      toastError(e, 'Couldn’t reschedule it')
    },
    onSuccess: (_saved, { item, date, silent }) => {
      if (silent) return
      toast.success(`Moved to ${formatShortDate(date)}`, {
        description: item.title,
        action: { label: 'Undo', onClick: () => mutation.mutate({ item: { ...item, date }, date: item.date, silent: true }) },
      })
    },
    onSettled: () => invalidateScopes(qc, SCOPES.calendar),
  })
  return mutation
}
