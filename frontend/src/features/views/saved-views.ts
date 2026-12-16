/** Pure helpers for saved views: which URL params a view owns and whether the page matches one. */

export const VIEW_KEYS = {
  tasks: ['q', 'priority', 'projectId', 'prospectId', 'due', 'tag', 'recurring', 'view', 'done'],
  prospects: ['q', 'source', 'stale', 'view'],
} as const

export type ViewKeyScope = keyof typeof VIEW_KEYS

/** The filters a view would save from the current URL (empty values dropped). */
export function currentFilters(scope: ViewKeyScope, params: URLSearchParams): Record<string, string> {
  const out: Record<string, string> = {}
  for (const k of VIEW_KEYS[scope]) {
    const v = params.get(k)
    if (v) out[k] = v
  }
  return out
}

/** Filters only (layout keys like `view` and `done` don't make a different view on their own). */
const LAYOUT_KEYS = new Set(['view', 'done'])
export const hasFilters = (filters: Record<string, string>) => Object.keys(filters).some((k) => !LAYOUT_KEYS.has(k))

export function sameFilters(a: Record<string, string>, b: Record<string, string>) {
  const strip = (f: Record<string, string>) =>
    Object.entries(f)
      .filter(([k, v]) => v && !LAYOUT_KEYS.has(k))
      .sort(([x], [y]) => x.localeCompare(y))
  return JSON.stringify(strip(a)) === JSON.stringify(strip(b))
}

/** New URL params that apply `filters`, keeping params the view doesn't own (e.g. `task`). */
export function applyFilters(scope: ViewKeyScope, params: URLSearchParams, filters: Record<string, string>, keepLayout = true): URLSearchParams {
  const next = new URLSearchParams(params)
  for (const k of VIEW_KEYS[scope]) if (!(keepLayout && LAYOUT_KEYS.has(k) && !(k in filters))) next.delete(k)
  for (const [k, v] of Object.entries(filters)) if ((VIEW_KEYS[scope] as readonly string[]).includes(k) && v) next.set(k, v)
  return next
}
