import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { toastError } from '@/lib/optimistic'
import { invalidateScopes } from '@/lib/query-client'
import { qk, SCOPES } from '@/lib/query-keys'
import type { ID, KnowledgeFilters, KnowledgeInput, KnowledgeKind } from '@/types'

export function useKnowledge(filters: KnowledgeFilters = {}) {
  return useQuery({ queryKey: qk.knowledge(filters), queryFn: () => api.knowledge.list(filters) })
}

export function useKnowledgeDoc(id: ID | undefined) {
  return useQuery({ queryKey: qk.knowledgeDoc(id ?? ''), queryFn: () => api.knowledge.get(id as ID), enabled: !!id })
}

export function useCreateDoc() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: KnowledgeInput) => api.knowledge.create(input),
    onSuccess: (d) => {
      invalidateScopes(qc, SCOPES.knowledge)
      toast.success('Document saved', { description: d.title })
    },
    onError: (e) => toastError(e, 'Couldn’t save the document'),
  })
}

export function useUpdateDoc() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, patch }: { id: ID; patch: Partial<KnowledgeInput> }) => api.knowledge.update(id, patch),
    onSuccess: () => {
      invalidateScopes(qc, SCOPES.knowledge)
      toast.success('Document updated')
    },
    onError: (e) => toastError(e, 'Couldn’t update the document'),
  })
}

export function useDeleteDoc() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: ID) => api.knowledge.remove(id),
    onSuccess: () => {
      invalidateScopes(qc, SCOPES.knowledge)
      toast.success('Document deleted')
    },
    onError: (e) => toastError(e, 'Couldn’t delete the document'),
  })
}

export function useUploadDoc() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ file, ...opts }: { file: File; kind?: KnowledgeKind; prospectId?: ID; projectId?: ID }) => api.knowledge.upload(file, opts),
    onSuccess: (d) => {
      invalidateScopes(qc, SCOPES.knowledge)
      toast.success('File uploaded', { description: `${d.title} · ${d.wordCount.toLocaleString()} words` })
    },
    onError: (e) => toastError(e, 'Upload failed'),
  })
}
