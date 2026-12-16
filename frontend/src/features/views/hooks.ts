import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { toastError } from '@/lib/optimistic'
import { qk } from '@/lib/query-keys'
import type { SavedView, ViewScope } from '@/types'

export function useSavedViews(scope: ViewScope) {
  return useQuery({ queryKey: qk.views(scope), queryFn: () => api.views.list(scope), staleTime: 5 * 60_000 })
}

export function useCreateView(scope: ViewScope) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: { name: string; filters: Record<string, string> }) => api.views.create({ scope, ...body }),
    onSuccess: (view) => {
      // Append only to a list we have; with none cached (still loading, or it failed) a one-item list would
      // pass for the whole list and hide the other views until it went stale, so fetch it instead.
      if (qc.getQueryData<SavedView[]>(qk.views(scope))) qc.setQueryData<SavedView[]>(qk.views(scope), (old) => (old?.some((v) => v.id === view.id) ? old : [...(old ?? []), view]))
      else void qc.invalidateQueries({ queryKey: qk.views(scope) })
      toast.success(`Saved view “${view.name}”`)
    },
    onError: (e) => toastError(e, 'Couldn’t save the view'),
  })
}

export function useDeleteView(scope: ViewScope) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (view: SavedView) => api.views.remove(view.id),
    onMutate: async (view) => {
      // A list fetch already on its way would otherwise land after this and bring the deleted view back.
      await qc.cancelQueries({ queryKey: qk.views(scope) })
      const prev = qc.getQueryData<SavedView[]>(qk.views(scope))
      qc.setQueryData<SavedView[]>(qk.views(scope), (old) => old?.filter((v) => v.id !== view.id))
      return { prev }
    },
    onError: (e, _v, ctx) => {
      qc.setQueryData(qk.views(scope), ctx?.prev)
      toastError(e, 'Couldn’t delete the view')
    },
    onSuccess: (_r, view) => toast.success(`Deleted view “${view.name}”`),
    onSettled: () => qc.invalidateQueries({ queryKey: qk.views(scope) }),
  })
}
