import { create } from 'zustand'

/**
 * Undoable deletes. Instead of asking "are you sure?", a delete hides the rows at once, shows a
 * toast with Undo and only calls the API once the undo window closes. Hidden ids are kept in a
 * small store so list queries can filter them out (`select`) even if they refetch meanwhile.
 * Pending deletes are flushed with `keepalive` when the page is hidden or closed, so nothing is lost.
 */

export const UNDO_WINDOW_MS = 5_000

export type UndoKind = 'task' | 'follow_up' | 'time_entry'

interface HiddenState {
  hidden: Record<UndoKind, string[]>
  hide: (kind: UndoKind, ids: string[]) => void
  show: (kind: UndoKind, ids: string[]) => void
}

export const useHiddenStore = create<HiddenState>()((set) => ({
  hidden: { task: [], follow_up: [], time_entry: [] },
  hide: (kind, ids) => set((s) => ({ hidden: { ...s.hidden, [kind]: [...new Set([...s.hidden[kind], ...ids])] } })),
  show: (kind, ids) => set((s) => ({ hidden: { ...s.hidden, [kind]: s.hidden[kind].filter((id) => !ids.includes(id)) } })),
}))

const EMPTY: string[] = []
/** Ids of rows of `kind` that are waiting to be deleted. Stable reference while nothing changes. */
export function useHiddenIds(kind: UndoKind): string[] {
  return useHiddenStore((s) => (s.hidden[kind].length ? s.hidden[kind] : EMPTY))
}

export function withoutHidden<T extends { id: string }>(rows: T[], hidden: string[]): T[] {
  return hidden.length ? rows.filter((r) => !hidden.includes(r.id)) : rows
}

interface PendingCommit {
  kind: UndoKind
  ids: string[]
  timer: ReturnType<typeof setTimeout>
  run: (keepalive: boolean) => void
}

const pending = new Map<number, PendingCommit>()
let seq = 0

export interface DeferredDelete {
  kind: UndoKind
  ids: string[]
  /** Performs the delete. `keepalive` is true when flushed on page exit. */
  commit: (ids: string[], opts: { keepalive: boolean }) => Promise<unknown>
  /** After the API call succeeded (refresh caches here). */
  onCommitted?: () => void | Promise<unknown>
  /** After the API call failed; the rows are shown again first. */
  onFailed?: (error: unknown) => void
  delayMs?: number
}

/** Hides the rows and schedules the delete. Returns `undo`, which is true if it cancelled in time. */
export function deferDelete(opts: DeferredDelete): { undo: () => boolean; flush: () => void } {
  const key = ++seq
  const store = useHiddenStore.getState()
  store.hide(opts.kind, opts.ids)
  let started = false
  const run = (keepalive: boolean) => {
    if (started) return
    started = true
    clearTimeout(entry.timer)
    pending.delete(key)
    opts
      .commit(opts.ids, { keepalive })
      .then(async () => {
        await opts.onCommitted?.()
        useHiddenStore.getState().show(opts.kind, opts.ids)
      })
      .catch((e: unknown) => {
        useHiddenStore.getState().show(opts.kind, opts.ids)
        opts.onFailed?.(e)
      })
  }
  const entry: PendingCommit = { kind: opts.kind, ids: opts.ids, timer: setTimeout(() => run(false), opts.delayMs ?? UNDO_WINDOW_MS), run }
  pending.set(key, entry)
  return {
    undo: () => {
      if (started) return false
      started = true
      clearTimeout(entry.timer)
      pending.delete(key)
      useHiddenStore.getState().show(opts.kind, opts.ids)
      return true
    },
    flush: () => run(false),
  }
}

/** Commits every pending delete now (used on page exit and in tests). */
export function flushPendingDeletes(keepalive = false) {
  for (const entry of [...pending.values()]) entry.run(keepalive)
}

export function pendingDeleteCount() {
  return pending.size
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => flushPendingDeletes(true))
}
