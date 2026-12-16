import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { api, type RagSearchInput } from '@/lib/api'
import { toastError } from '@/lib/optimistic'
import { invalidateScopes } from '@/lib/query-client'
import { qk, SCOPES } from '@/lib/query-keys'
import type { AiStatus, EmailPurpose, ID } from '@/types'

export const AI_DISABLED_STATUS: AiStatus = { enabled: false, providers: [], primary: null }

export function useAiStatus() {
  return useQuery({
    queryKey: qk.aiStatus,
    queryFn: async () => {
      try {
        return await api.ai.status()
      } catch {
        // Unreachable / misconfigured AI → degrade gracefully.
        return AI_DISABLED_STATUS
      }
    },
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  })
}

/** True only when the backend reports AI as enabled. Every AI surface is gated on this. */
export function useAiEnabled() {
  return useAiStatus().data?.enabled === true
}

export function useConversations(enabled = true) {
  return useQuery({ queryKey: qk.conversations, queryFn: () => api.ai.conversations(), enabled })
}

export function useDeleteConversation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: ID) => api.ai.deleteConversation(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.conversations })
      toast.success('Conversation deleted')
    },
    onError: (e) => toastError(e),
  })
}

export function useBriefing(enabled: boolean) {
  return useQuery({ queryKey: qk.briefing, queryFn: () => api.ai.briefing(), enabled, staleTime: 15 * 60_000, retry: false, refetchOnWindowFocus: false })
}

export function useProspectInsights() {
  return useMutation({ mutationFn: (id: ID) => api.ai.insights(id), onError: (e) => toastError(e, 'Couldn’t get insights') })
}

export function useDraftEmail() {
  return useMutation({
    mutationFn: (body: { prospectId: ID; purpose: EmailPurpose; notes?: string }) => api.ai.draftEmail(body),
    onError: (e) => toastError(e, 'Couldn’t draft the email'),
  })
}

export function useBreakdownTask() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (taskId: ID) => api.ai.breakdown(taskId, true),
    onSuccess: (res) => {
      invalidateScopes(qc, SCOPES.tasks)
      toast.success(res.created.length ? `Added ${res.created.length} subtasks` : 'No subtasks suggested')
    },
    onError: (e) => toastError(e, 'Couldn’t break down the task'),
  })
}

export function useRagStats(enabled: boolean) {
  return useQuery({ queryKey: qk.ragStats, queryFn: () => api.ai.ragStats(), enabled, retry: false })
}

export function useRagSearch() {
  return useMutation({ mutationFn: (input: RagSearchInput) => api.ai.ragSearch(input), onError: (e) => toastError(e, 'Search failed') })
}

export function useReindex() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => api.ai.ragReindex(),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.ragStats })
      toast.success('Reindex started', { description: 'Your knowledge index is being rebuilt.' })
    },
    onError: (e) => toastError(e, 'Couldn’t reindex'),
  })
}
