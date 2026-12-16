import { QueryClient } from '@tanstack/react-query'
import { ApiError } from '@/lib/api'
import type { QueryScope } from '@/lib/query-keys'

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        refetchOnWindowFocus: true,
        retry: (failureCount, error) => {
          if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false
          if (error instanceof ApiError && error.status === 503) return false
          return failureCount < 2
        },
      },
      mutations: { retry: false },
    },
  })
}

export const queryClient = createQueryClient()

export function invalidateScopes(client: QueryClient, scopes: readonly QueryScope[]) {
  for (const scope of scopes) void client.invalidateQueries({ queryKey: typeof scope === 'string' ? [scope] : [...scope] })
}
