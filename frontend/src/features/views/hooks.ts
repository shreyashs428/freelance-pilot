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
      qc.setQueryData<SavedView[]>(qk.views(scope), (old) => [...(old ?? []), view])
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
      const prev = qc.getQueryData<SavedView[]>(qk.views(scope))
      qc.setQueryData<SavedView[]>(qk.views(scope), (old) => old?.filter((v) => v.id !== view.id))
      return { prev }
    },
    onError: (e, _v, ctx) => {
      qc.setQueryData(qk.views(scope), ctx?.prev)
      toastError(e, 'Couldn’t delete the view')
    },
    onSuccess: (_r, view) => toast.success(`Deleted view “${view.name}”`),
  })
}
