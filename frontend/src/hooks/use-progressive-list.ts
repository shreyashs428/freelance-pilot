import { useState } from 'react'

export interface ProgressiveList<T> {
  visible: T[]
  total: number
  remaining: number
  hasMore: boolean
  showMore: () => void
  showAll: () => void
}

/** Pure core of the hook: how many rows to render for a given step count. */
export function progressiveCount(total: number, pageSize: number, pages: number) {
  return Math.min(total, Math.max(1, pages) * Math.max(1, pageSize))
}

/**
 * Renders long lists a page at a time ("Show more") so big accounts stay fast without adding a
 * virtualisation library. The window resets to the first page whenever `resetKey` changes
 * (e.g. a filter or search term), so a new result set never opens half-way down.
 */
export function useProgressiveList<T>(items: readonly T[], { pageSize = 50, resetKey = '' }: { pageSize?: number; resetKey?: string } = {}): ProgressiveList<T> {
  const [pages, setPages] = useState(1)
  const [key, setKey] = useState(resetKey)
  if (key !== resetKey) {
    setKey(resetKey)
    setPages(1)
  }
  const count = progressiveCount(items.length, pageSize, key !== resetKey ? 1 : pages)
  return {
    visible: count >= items.length ? (items as T[]) : items.slice(0, count),
    total: items.length,
    remaining: Math.max(0, items.length - count),
    hasMore: count < items.length,
    showMore: () => setPages((p) => p + 1),
    showAll: () => setPages(Math.ceil(items.length / Math.max(1, pageSize))),
  }
}
