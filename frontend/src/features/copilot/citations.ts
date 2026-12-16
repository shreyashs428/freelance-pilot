import type { SourceItem } from '@/types'

const CITE_RE = /\[(\d{1,3}(?:\s*,\s*\d{1,3})*)\](?![(:])/g

/**
 * Turn `[1]`, `[1, 2]` and `[1][2]` markers into markdown links `[1](#cite-1)` so the
 * markdown renderer can show them as citation chips. Code spans/blocks are left alone and
 * only refs that exist in `sources` are converted.
 */
export function linkifyCitations(text: string, sources: Pick<SourceItem, 'ref'>[]): string {
  if (!text || sources.length === 0) return text
  const valid = new Set(sources.map((s) => s.ref))
  const parts = text.split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/g)
  return parts
    .map((part, i) => {
      if (i % 2 === 1) return part // code
      return part.replace(CITE_RE, (match, group: string) => {
        const refs = group.split(',').map((r) => Number(r.trim()))
        if (!refs.every((r) => valid.has(r))) return match
        return refs.map((r) => `[${r}](#cite-${r})`).join('')
      })
    })
    .join('')
}

export function citeRefFromHref(href: string | undefined): number | null {
  if (!href) return null
  const m = /^#cite-(\d+)$/.exec(href)
  return m ? Number(m[1]) : null
}

/** Where a source links to inside the app. Tasks open in the drawer (returns kind 'task'). */
export function sourceTarget(source: SourceItem): { kind: 'route'; to: string } | { kind: 'task'; id: string } | null {
  switch (source.sourceType) {
    case 'prospect':
      return { kind: 'route', to: `/prospects/${source.entityId}` }
    case 'project':
      return { kind: 'route', to: `/projects/${source.entityId}` }
    case 'task':
      return { kind: 'task', id: source.entityId }
    case 'doc':
      return { kind: 'route', to: `/knowledge/${source.entityId}` }
    case 'activity': {
      const pid = source.prospectId ?? (source.metadata?.prospectId as string | undefined)
      return pid ? { kind: 'route', to: `/prospects/${pid}` } : null
    }
    default:
      return null
  }
}
