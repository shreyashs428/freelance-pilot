import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { toastError } from '@/lib/optimistic'
import { qk } from '@/lib/query-keys'
import type { NotificationFeed } from '@/types'

export function useNotifications() {
  return useQuery({ queryKey: qk.notifications, queryFn: () => api.notifications.feed(), staleTime: 30_000, refetchInterval: 60_000 })
}

function markLocally(feed: NotificationFeed, ids: string[] | 'all', read: boolean): NotificationFeed {
  const items = feed.items.map((n) => (ids === 'all' || ids.includes(n.id) ? { ...n, read } : n))
  return { ...feed, items, unread: items.filter((n) => !n.read).length }
}

/** Mark read / unread with an optimistic badge update. */
export function useMarkNotifications() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ ids, read }: { ids: string[] | 'all'; read: boolean }) =>
      read ? api.notifications.read(ids === 'all' ? { all: true } : { ids }) : api.notifications.unread(ids === 'all' ? [] : ids),
    onMutate: async ({ ids, read }) => {
      await qc.cancelQueries({ queryKey: qk.notifications })
      const prev = qc.getQueryData<NotificationFeed>(qk.notifications)
      if (prev) qc.setQueryData(qk.notifications, markLocally(prev, ids, read))
      return { prev }
    },
    onError: (e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(qk.notifications, ctx.prev)
      toastError(e, 'Couldn’t update notifications')
    },
    onSuccess: (feed) => qc.setQueryData(qk.notifications, feed),
  })
}
