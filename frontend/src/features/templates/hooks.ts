import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { qk } from '@/lib/query-keys'
import type { ID } from '@/types'

export function useTemplates(enabled = true) {
  return useQuery({ queryKey: qk.templates, queryFn: () => api.templates.list(), enabled })
}

/** Rendering is a pure read on the server: cache it per template + prospect. */
export function useRenderedTemplate(templateId: ID | null, prospectId?: ID) {
  return useQuery({
    queryKey: [...qk.templates, 'render', templateId, prospectId ?? null],
    queryFn: () => api.templates.render({ templateId: templateId as ID, prospectId }),
    enabled: !!templateId,
  })
}
