import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { api, type RagSearchInput } from '@/lib/api'
import { toastError } from '@/lib/optimistic'
import { invalidateScopes } from '@/lib/query-client'
import { qk, SCOPES } from '@/lib/query-keys'
import type { AiStatus, Conversation, EmailPurpose, ID, Memory, MemoryInput } from '@/types'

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

/**
 * "Check again": asks the backend for a fresh check of the AI service (its answer is otherwise cached
 * for ~30 s, so a key added a moment ago still read as disabled) and stores the result.
 */
export function useRecheckAiStatus() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => api.ai.status(true).catch(() => AI_DISABLED_STATUS),
    onSuccess: (status) => qc.setQueryData(qk.aiStatus, status),
  })
}

/** True only when the backend reports AI as enabled. Every surface that calls a model is gated on this. */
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

export function useGenerateProposal() {
  return useMutation({
    mutationFn: (body: { prospectId: ID; brief?: string }) => api.ai.proposal(body),
    onError: (e) => toastError(e, 'Couldn’t write the proposal'),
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

export function useRenameConversation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, title }: { id: ID; title: string }) => api.ai.renameConversation(id, title),
    onMutate: async ({ id, title }) => {
      await qc.cancelQueries({ queryKey: qk.conversations })
      const previous = qc.getQueryData<Conversation[]>(qk.conversations)
      qc.setQueryData<Conversation[]>(qk.conversations, (list) => list?.map((c) => (c.id === id ? { ...c, title, titleSource: 'user' } : c)))
      return { previous }
    },
    onError: (e, _vars, context) => {
      if (context?.previous) qc.setQueryData(qk.conversations, context.previous)
      toastError(e, 'Couldn’t rename the conversation')
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: qk.conversations }),
  })
}

// ---- Next best actions (works without AI: computed by the backend)

export function useNextActions(limit = 6) {
  return useQuery({ queryKey: [...qk.nextActions, limit], queryFn: () => api.nextActions(limit), staleTime: 60_000 })
}

// ---- Long-term memory

export function useMemories(enabled = true) {
  return useQuery({ queryKey: qk.memories, queryFn: () => api.ai.memories.list(), enabled })
}

export function useCreateMemory() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: MemoryInput) => api.ai.memories.create(body),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: qk.memories })
      toast.success(res.created ? 'Memory saved' : 'Already remembered')
    },
    onError: (e) => toastError(e, 'Couldn’t save the memory'),
  })
}

export function useUpdateMemory() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...body }: { id: ID } & Partial<MemoryInput>) => api.ai.memories.update(id, body),
    onMutate: async ({ id, ...body }) => {
      await qc.cancelQueries({ queryKey: qk.memories })
      const previous = qc.getQueryData<Memory[]>(qk.memories)
      qc.setQueryData<Memory[]>(qk.memories, (list) => list?.map((m) => (m.id === id ? { ...m, ...body } : m)))
      return { previous }
    },
    onError: (e, _vars, context) => {
      if (context?.previous) qc.setQueryData(qk.memories, context.previous)
      toastError(e, 'Couldn’t update the memory')
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: qk.memories }),
  })
}

export function useDeleteMemory() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: ID) => api.ai.memories.remove(id),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: qk.memories })
      const previous = qc.getQueryData<Memory[]>(qk.memories)
      qc.setQueryData<Memory[]>(qk.memories, (list) => list?.filter((m) => m.id !== id))
      return { previous }
    },
    onError: (e, _id, context) => {
      if (context?.previous) qc.setQueryData(qk.memories, context.previous)
      toastError(e, 'Couldn’t delete the memory')
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: qk.memories }),
  })
}

export function useClearMemories() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => api.ai.memories.clear(),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: qk.memories })
      toast.success(`Forgot ${res.deleted} ${res.deleted === 1 ? 'memory' : 'memories'}`)
    },
    onError: (e) => toastError(e, 'Couldn’t clear memories'),
  })
}

// ---- Usage / observability

export function useAiUsage(days: number, enabled = true) {
  return useQuery({ queryKey: qk.aiUsage(days), queryFn: () => api.ai.usage(days), enabled, staleTime: 60_000 })
}
