import { BookOpen, CheckSquare, FileText, FolderKanban, MessageSquare, UserRound } from 'lucide-react'
import { SOURCE_TYPE_LABELS } from '@/lib/constants'
import type { CorpusSourceType, SourceItem } from '@/types'
import { sourceTarget } from './citations'
import { useOpenSource } from './citation-chip'

const ICON: Record<CorpusSourceType, typeof FileText> = { doc: FileText, prospect: UserRound, activity: MessageSquare, task: CheckSquare, project: FolderKanban }

export function SourcesFooter({ sources }: { sources: SourceItem[] }) {
  const open = useOpenSource()
  if (!sources.length) return null
  return (
    <div className="border-t border-border pt-2.5">
      <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">
        <BookOpen className="size-3" /> Sources
      </p>
      <ol className="flex flex-wrap gap-1.5">
        {sources.map((s) => {
          const Icon = ICON[s.sourceType] ?? FileText
          const linkable = !!sourceTarget(s)
          return (
            <li key={s.ref}>
              <button
                type="button"
                disabled={!linkable}
                onClick={() => open(s)}
                title={s.snippet}
                className="inline-flex max-w-60 items-center gap-1.5 rounded-lg border border-border bg-surface px-2 py-1 text-[11px] text-fg-muted transition-colors hover:border-accent/40 hover:text-fg disabled:cursor-default disabled:hover:border-border"
              >
                <span className="font-semibold tabular text-accent">{s.ref}</span>
                <Icon className="size-3 shrink-0" aria-label={SOURCE_TYPE_LABELS[s.sourceType]} />
                <span className="truncate">{s.title}</span>
              </button>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
