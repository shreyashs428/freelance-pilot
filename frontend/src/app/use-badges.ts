import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { qk } from '@/lib/query-keys'

/** Nav badge counts derived from the (cached) dashboard summary. */
export function useNavBadges() {
  const { data } = useQuery({ queryKey: qk.dashboard, queryFn: () => api.dashboard(), staleTime: 60_000 })
  return {
    '/tasks': data ? data.tasks.overdue + data.tasks.dueToday : 0,
    '/follow-ups': data ? data.followUps.overdue + data.followUps.dueToday : 0,
    '/invoices': data?.invoices?.overdueCount ?? 0,
  } as Record<string, number>
}
