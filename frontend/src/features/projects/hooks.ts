import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { toastError } from '@/lib/optimistic'
import { invalidateScopes } from '@/lib/query-client'
import { qk, SCOPES } from '@/lib/query-keys'
import type { ID, ProjectInput, ProjectStatus } from '@/types'

export function useProjects(params: { status?: ProjectStatus } = {}) {
  return useQuery({ queryKey: qk.projects(params), queryFn: () => api.projects.list(params), staleTime: 60_000 })
}

export function useProject(id: ID | undefined) {
  return useQuery({ queryKey: qk.project(id ?? ''), queryFn: () => api.projects.get(id as ID), enabled: !!id })
}

export function useCreateProject() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: ProjectInput) => api.projects.create(input),
    onSuccess: (p) => {
      invalidateScopes(qc, SCOPES.projects)
      toast.success('Project created', { description: p.name })
    },
    onError: (e) => toastError(e, 'Couldn’t create the project'),
  })
}

export function useUpdateProject() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, patch }: { id: ID; patch: Partial<ProjectInput> }) => api.projects.update(id, patch),
    onSuccess: () => {
      invalidateScopes(qc, SCOPES.projects)
      toast.success('Project updated')
    },
    onError: (e) => toastError(e, 'Couldn’t update the project'),
  })
}

export function useDeleteProject() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: ID) => api.projects.remove(id),
    onSuccess: () => {
      invalidateScopes(qc, SCOPES.projects)
      toast.success('Project deleted')
    },
    onError: (e) => toastError(e, 'Couldn’t delete the project'),
  })
}
