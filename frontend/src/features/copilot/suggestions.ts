import type { NextAction } from '@/types'

export interface Suggestion {
  title: string
  prompt: string
  /** True when it comes from the user's live data (next best actions). */
  live?: boolean
}

/**
 * Empty-chat suggestions: the top live next-best-actions first (they are specific to the user's
 * data right now), then the generic starters, de-duplicated and capped.
 */
export function buildSuggestions(actions: NextAction[] | undefined, defaults: readonly Suggestion[], max = 4, maxLive = 2): Suggestion[] {
  const live = (actions ?? [])
    .filter((a) => a.prompt && a.title)
    .slice(0, maxLive)
    .map((a) => ({ title: a.title, prompt: a.prompt, live: true }))
  const seen = new Set<string>()
  const out: Suggestion[] = []
  for (const s of [...live, ...defaults]) {
    const key = s.title.trim().toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(s)
    if (out.length >= max) break
  }
  return out
}
