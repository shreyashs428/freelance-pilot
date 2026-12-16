import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { toastError } from '@/lib/optimistic'
import { qk } from '@/lib/query-keys'
import type { Onboarding, OnboardingStep } from '@/types'

export function useOnboarding() {
  return useQuery({ queryKey: qk.onboarding, queryFn: () => api.onboarding.get(), staleTime: 30_000 })
}

export function useSetOnboardingDismissed() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (dismissed: boolean) => api.onboarding.setDismissed(dismissed),
    onSuccess: (data) => qc.setQueryData(qk.onboarding, data),
    onError: (e) => toastError(e, 'Could not update the checklist'),
  })
}

/** The step to highlight: the first one not yet done. */
export function nextStep(o: Onboarding): OnboardingStep | null {
  return o.steps.find((s) => !s.done) ?? null
}
