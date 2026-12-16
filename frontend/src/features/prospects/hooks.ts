import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import { deferDelete, UNDO_WINDOW_MS, useHiddenIds, withoutHidden } from '@/lib/undo'
import { toast } from 'sonner'
import { api, type ReorderProspectItem } from '@/lib/api'
import { STAGE_META } from '@/lib/constants'
import { patchListItems, removeListItems, rollback, snapshot, toastError } from '@/lib/optimistic'
import { invalidateScopes } from '@/lib/query-client'
import { qk, SCOPES } from '@/lib/query-keys'
import type {
  CalendarView,
  MergeChoice,
  MergeField,
  ActivityInput,
  FollowUp,
  FollowUpInput,
  FollowUpPatch,
  FollowUpStatusFilter,
  ID,
  Prospect,
  ProspectDetail,
  ProspectFilters,
  ProspectInput,
} from '@/types'

export function useProspects(filters: ProspectFilters = {}) {
  return useQuery({ queryKey: qk.prospects(filters), queryFn: () => api.prospects.list(filters) })
}

export function usePipelineAnalytics(months = 6) {
  return useQuery({ queryKey: qk.pipelineAnalytics(months), queryFn: () => api.prospects.analytics(months), placeholderData: (prev) => prev })
}

export function useDuplicateProspects(enabled = true) {
  return useQuery({ queryKey: qk.duplicates, queryFn: () => api.prospects.duplicates(), enabled, staleTime: 60_000 })
}

export function useMergeProspects() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ targetId, sourceId, fields }: { targetId: ID; sourceId: ID; fields?: Partial<Record<MergeField, MergeChoice>> }) =>
      api.prospects.merge(targetId, sourceId, fields),
    onSuccess: (p, { sourceId }) => {
      qc.removeQueries({ queryKey: qk.prospect(sourceId) })
      qc.setQueryData(qk.prospect(p.id), p)
      invalidateScopes(qc, SCOPES.merge)
      toast.success('Prospects merged', { description: `History moved into ${p.name}` })
    },
    onError: (e) => toastError(e, 'Couldn’t merge the prospects'),
  })
}

export function useProspect(id: ID | undefined) {
  // Tasks deleted from a drawer opened on this page wait out their undo window hidden (follow-up rows hide themselves).
  const hidden = useHiddenIds('task')
  const select = useCallback(
    (p: ProspectDetail) => (hidden.length && p.tasks?.some((t) => hidden.includes(t.id)) ? { ...p, tasks: withoutHidden(p.tasks, hidden) } : p),
    [hidden],
  )
  return useQuery({ queryKey: qk.prospect(id ?? ''), queryFn: () => api.prospects.get(id as ID), enabled: !!id, select })
}

export function useCreateProspect() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: ProspectInput) => api.prospects.create(input),
    onSuccess: (p) => {
      invalidateScopes(qc, SCOPES.prospects)
      toast.success('Prospect added', { description: p.company ? `${p.name} · ${p.company}` : p.name })
    },
    onError: (e) => toastError(e, 'Couldn’t add the prospect'),
  })
}

export function useUpdateProspect() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, patch }: { id: ID; patch: Partial<ProspectInput> }) => api.prospects.update(id, patch),
    onMutate: async ({ id, patch }) => {
      const snap = await snapshot(qc, ['prospects', 'prospect'])
      patchListItems<Prospect>(qc, 'prospects', id, (p) => ({ ...p, ...patch }) as Prospect)
      qc.setQueryData<ProspectDetail>(qk.prospect(id), (old) => (old ? ({ ...old, ...patch } as ProspectDetail) : old))
      return { snap }
    },
    onError: (e, _v, ctx) => {
      rollback(qc, ctx?.snap)
      toastError(e, 'Couldn’t update the prospect')
    },
    onSettled: () => invalidateScopes(qc, [...SCOPES.prospects, ...SCOPES.activities]),
  })
}

export function useDeleteProspect() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: ID) => api.prospects.remove(id),
    onMutate: async (id) => {
      const snap = await snapshot(qc, ['prospects'])
      removeListItems(qc, 'prospects', id)
      return { snap }
    },
    onError: (e, _v, ctx) => {
      rollback(qc, ctx?.snap)
      toastError(e, 'Couldn’t delete the prospect')
    },
    onSuccess: () => toast.success('Prospect deleted'),
    onSettled: () => invalidateScopes(qc, SCOPES.prospects),
  })
}

export function useReorderProspects(filters: ProspectFilters) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ items }: { items: ReorderProspectItem[]; next: Prospect[] }) => api.prospects.reorder(items),
    onMutate: async ({ next }) => {
      const snap = await snapshot(qc, ['prospects'])
      qc.setQueryData(qk.prospects(filters), next)
      return { snap }
    },
    onError: (e, _v, ctx) => {
      rollback(qc, ctx?.snap)
      toastError(e, 'Couldn’t move the deal — changes were reverted')
    },
    onSettled: () => invalidateScopes(qc, [...SCOPES.prospects, ...SCOPES.activities]),
  })
}

/** Stage change through PATCH (logs a stage_change activity server-side). */
export function useMoveProspectStage() {
  const update = useUpdateProspect()
  return {
    ...update,
    move: (p: Prospect, stage: Prospect['stage'], onWon?: () => void) => {
      if (p.stage === stage) return
      update.mutate(
        { id: p.id, patch: { stage } },
        {
          onSuccess: () => {
            if (stage === 'won') {
              onWon?.()
              toast.success(`Deal won — ${p.name}`, { description: 'Nice work! 🎉' })
            } else toast.success(`Moved to ${STAGE_META[stage].label}`, { description: p.name })
          },
        },
      )
    },
  }
}

export function useAddActivity(prospectId: ID) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: ActivityInput) => api.prospects.addActivity(prospectId, input),
    onSuccess: () => {
      invalidateScopes(qc, SCOPES.activities)
      toast.success('Activity logged')
    },
    onError: (e) => toastError(e, 'Couldn’t log the activity'),
  })
}

export function useFollowUps(params: { status?: FollowUpStatusFilter; prospectId?: ID } = {}) {
  const hidden = useHiddenIds('follow_up')
  const select = useCallback((rows: FollowUp[]) => withoutHidden(rows, hidden), [hidden])
  return useQuery({ queryKey: qk.followUps(params), queryFn: () => api.followUps.list(params), select })
}

export function useCreateFollowUp() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: FollowUpInput) => api.followUps.create(input),
    onSuccess: () => {
      invalidateScopes(qc, SCOPES.followUps)
      toast.success('Follow-up scheduled')
    },
    onError: (e) => toastError(e, 'Couldn’t schedule the follow-up'),
  })
}

export function useUpdateFollowUp() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, patch }: { id: ID; patch: FollowUpPatch }) => api.followUps.update(id, patch),
    onMutate: async ({ id, patch }) => {
      const snap = await snapshot(qc, ['follow-ups', 'prospect', 'dashboard'])
      const apply = (f: FollowUp): FollowUp => ({
        ...f,
        ...patch,
        completedAt: patch.done === undefined ? f.completedAt : patch.done ? new Date().toISOString() : null,
      })
      patchListItems<FollowUp>(qc, 'follow-ups', id, apply)
      qc.setQueriesData<ProspectDetail>({ queryKey: ['prospect'] }, (old) =>
        old?.followUps ? { ...old, followUps: old.followUps.map((f) => (f.id === id ? apply(f) : f)) } : old,
      )
      return { snap }
    },
    onError: (e, _v, ctx) => {
      rollback(qc, ctx?.snap)
      toastError(e, 'Couldn’t update the follow-up')
    },
    onSettled: () => invalidateScopes(qc, SCOPES.followUps),
  })
}

/** Undoable delete (see lib/undo.ts): hidden at once, removed when the Undo toast expires. */
export function useDeleteFollowUp() {
  const qc = useQueryClient()
  return useCallback(
    (f: Pick<FollowUp, 'id' | 'title'>) => {
      const handle = deferDelete({
        kind: 'follow_up',
        ids: [f.id],
        commit: ([id], o) => api.followUps.remove(id, o),
        onCommitted: () => {
          // Out of the caches before the row stops being hidden, so it doesn't flash back until the refetch lands.
          removeListItems(qc, 'follow-ups', f.id)
          qc.setQueriesData<ProspectDetail>({ queryKey: ['prospect'] }, (old) =>
            old?.followUps?.some((x) => x.id === f.id) ? { ...old, followUps: old.followUps.filter((x) => x.id !== f.id) } : old,
          )
          qc.setQueriesData<CalendarView>({ queryKey: ['calendar'] }, (old) =>
            old?.items?.some((i) => i.type === 'follow_up' && i.entityId === f.id) ? { ...old, items: old.items.filter((i) => !(i.type === 'follow_up' && i.entityId === f.id)) } : old,
          )
          invalidateScopes(qc, SCOPES.followUps)
        },
        onFailed: (e) => toastError(e, 'Couldn’t remove the follow-up'),
      })
      toast('Follow-up removed', { description: f.title, duration: UNDO_WINDOW_MS, action: { label: 'Undo', onClick: () => handle.undo() } })
    },
    [qc],
  )
}
