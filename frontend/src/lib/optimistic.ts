import type { QueryClient, QueryKey } from '@tanstack/react-query'
import { toast } from 'sonner'
import { errorMessage } from '@/lib/api'

type Snapshot = [QueryKey, unknown][]

/** Cancel in-flight queries for the given scopes and snapshot their data (for rollback). */
export async function snapshot(client: QueryClient, scopes: string[]): Promise<Snapshot> {
  await Promise.all(scopes.map((s) => client.cancelQueries({ queryKey: [s] })))
  return scopes.flatMap((s) => client.getQueriesData({ queryKey: [s] }))
}

export function rollback(client: QueryClient, snap: Snapshot | undefined) {
  snap?.forEach(([key, data]) => client.setQueryData(key, data))
}

/** Patch every cached array under `scope` whose items match `id`. */
export function patchListItems<T extends { id: string }>(client: QueryClient, scope: string, id: string, patch: (item: T) => T) {
  client.setQueriesData<unknown>({ queryKey: [scope] }, (old: unknown) => {
    if (!Array.isArray(old)) return old
    return (old as T[]).map((item) => (item.id === id ? patch(item) : item))
  })
}

export function removeListItems(client: QueryClient, scope: string, id: string) {
  client.setQueriesData<unknown>({ queryKey: [scope] }, (old: unknown) => {
    if (!Array.isArray(old)) return old
    return (old as { id: string }[]).filter((item) => item.id !== id)
  })
}

export function toastError(err: unknown, fallback = 'Something went wrong') {
  toast.error(errorMessage(err, fallback))
}
