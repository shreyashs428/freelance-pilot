import { Database, ExternalLink, Gauge, RefreshCw, Search, Sparkles, Wand2 } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, Input, Select, Skeleton, SkeletonText } from '@/components/ui'
import { useRagSearch, useRagStats, useReindex } from '@/features/ai/hooks'
import { sourceTarget } from '@/features/copilot/citations'
import { SOURCE_TYPE_LABELS } from '@/lib/constants'
import { formatNumber, formatRelativeTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useUiStore } from '@/stores/ui'
import { CORPUS_SOURCE_TYPES, type CorpusSourceType, type RetrievedChunk } from '@/types'

const SCORE_KEYS = [
  { key: 'bm25', label: 'BM25', color: 'bg-amber-500' },
  { key: 'dense', label: 'Dense', color: 'bg-sky-500' },
  { key: 'rrf', label: 'RRF', color: 'bg-violet-500' },
  { key: 'rerank', label: 'Rerank', color: 'bg-emerald-500' },
] as const

type ScoreKey = (typeof SCORE_KEYS)[number]['key']

/** Per-metric max |value| across results so bars are comparable within a query. */
export function scoreMaxima(results: RetrievedChunk[]): Record<ScoreKey, number> {
  const out = { bm25: 0, dense: 0, rrf: 0, rerank: 0 }
  for (const r of results) for (const k of Object.keys(out) as ScoreKey[]) out[k] = Math.max(out[k], Math.abs(r.scores?.[k] ?? 0))
  return out
}

function fmtScore(v: number) {
  return Math.abs(v) < 0.1 ? v.toFixed(4) : v.toFixed(3)
}

function ResultCard({ r, rank, maxima }: { r: RetrievedChunk; rank: number; maxima: Record<ScoreKey, number> }) {
  const [expanded, setExpanded] = useState(false)
  const navigate = useNavigate()
  const openTask = useUiStore((s) => s.openTask)
  const target = sourceTarget({ ref: rank, title: r.title, sourceType: r.sourceType, entityId: r.entityId, snippet: '', score: r.score, metadata: r.metadata })
  const open = () => {
    if (!target) return
    if (target.kind === 'task') openTask(target.id)
    else navigate(target.to)
  }
  return (
    <motion.li initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0, transition: { delay: rank * 0.04 } }} className="rounded-xl border border-border bg-surface p-4 shadow-soft">
      <div className="flex items-start gap-3">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-xs font-bold tabular text-accent">{rank}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="truncate text-[13px] font-semibold">{r.title}</h4>
            <Badge tone="neutral">{SOURCE_TYPE_LABELS[r.sourceType] ?? r.sourceType}</Badge>
            {target && (
              <button type="button" onClick={open} className="inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline">
                Open <ExternalLink className="size-3" />
              </button>
            )}
          </div>
          <p className={cn('mt-1.5 whitespace-pre-wrap text-[13px] leading-relaxed text-fg-muted', !expanded && 'line-clamp-3')}>{r.text}</p>
          {r.text.length > 220 && (
            <button type="button" onClick={() => setExpanded((e) => !e)} className="mt-1 text-[11px] font-medium text-fg-subtle hover:text-fg">
              {expanded ? 'Show less' : 'Show more'}
            </button>
          )}
        </div>
        <div className="text-right">
          <div className="text-[10px] font-medium uppercase tracking-wider text-fg-subtle">Score</div>
          <div className="text-sm font-semibold tabular">{fmtScore(r.score)}</div>
        </div>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
        {SCORE_KEYS.map(({ key, label, color }) => {
          const v = r.scores?.[key]
          const pct = v === undefined || !maxima[key] ? 0 : (Math.abs(v) / maxima[key]) * 100
          return (
            <div key={key}>
              <div className="flex justify-between text-[10px] font-medium uppercase tracking-wider text-fg-subtle">
                <dt>{label}</dt>
                <dd className="tabular text-fg-muted">{v === undefined ? '—' : fmtScore(v)}</dd>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-3" aria-hidden="true">
                <motion.div className={cn('h-full rounded-full', color)} initial={{ width: 0 }} animate={{ width: `${pct}%` }} transition={{ duration: 0.6, delay: 0.1 + rank * 0.03 }} />
              </div>
            </div>
          )
        })}
      </dl>
    </motion.li>
  )
}

function IndexStats() {
  const stats = useRagStats(true)
  const reindex = useReindex()
  return (
    <Card>
      <CardHeader
        title="Index"
        icon={<Database />}
        action={
          <Button size="sm" variant="secondary" leftIcon={<RefreshCw />} loading={reindex.isPending} onClick={() => reindex.mutate()}>
            Reindex
          </Button>
        }
      />
      <CardBody>
        {stats.isLoading ? (
          <SkeletonText lines={3} />
        ) : stats.data ? (
          <dl className="grid grid-cols-2 gap-4 text-[13px]">
            <div>
              <dt className="text-xs text-fg-subtle">Chunks</dt>
              <dd className="text-lg font-semibold tabular">{formatNumber(stats.data.chunks)}</dd>
            </div>
            <div>
              <dt className="text-xs text-fg-subtle">Documents</dt>
              <dd className="text-lg font-semibold tabular">{formatNumber(stats.data.documents)}</dd>
            </div>
            <div className="col-span-2">
              <dt className="text-xs text-fg-subtle">Embedder</dt>
              <dd className="truncate font-mono text-xs">{stats.data.embedder}</dd>
            </div>
            <div className="col-span-2">
              <dt className="text-xs text-fg-subtle">Last synced</dt>
              <dd>{stats.data.lastSyncedAt ? formatRelativeTime(stats.data.lastSyncedAt) : 'Never'}</dd>
            </div>
          </dl>
        ) : (
          <p className="text-[13px] text-fg-subtle">Index stats unavailable.</p>
        )}
      </CardBody>
    </Card>
  )
}

export function RetrievalPlayground() {
  const [query, setQuery] = useState('')
  const [k, setK] = useState('8')
  const [types, setTypes] = useState<CorpusSourceType[]>([])
  const search = useRagSearch()
  const data = search.data
  const maxima = data ? scoreMaxima(data.results) : null
  const timings = data ? Object.entries(data.timingsMs) : []
  const totalMs = timings.find(([key]) => key === 'total')?.[1] ?? timings.reduce((s, [, v]) => s + v, 0)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!query.trim()) return
    search.mutate({ query: query.trim(), k: Number(k), sourceTypes: types.length ? types : undefined })
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
      <div className="min-w-0 space-y-4">
        <Card>
          <CardBody>
            <form onSubmit={submit} className="space-y-3">
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input leftIcon={<Search />} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Ask your knowledge base… e.g. “what rate did I quote Acme?”" aria-label="Retrieval query" className="flex-1" inputSize="lg" />
                <div className="flex gap-2">
                  <Select aria-label="Number of results" value={k} onChange={(e) => setK(e.target.value)} options={['3', '5', '8', '12', '20'].map((v) => ({ value: v, label: `Top ${v}` }))} selectSize="lg" className="w-28" />
                  <Button type="submit" variant="primary" size="lg" loading={search.isPending} leftIcon={<Sparkles />}>
                    Retrieve
                  </Button>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Source types">
                <span className="mr-1 text-xs text-fg-subtle">Sources:</span>
                {CORPUS_SOURCE_TYPES.map((t) => {
                  const on = types.includes(t)
                  return (
                    <button
                      key={t}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setTypes((prev) => (on ? prev.filter((x) => x !== t) : [...prev, t]))}
                      className={cn('h-7 rounded-full px-3 text-xs font-medium ring-1 ring-inset transition-colors', on ? 'bg-accent-soft text-accent ring-accent/40' : 'text-fg-muted ring-border hover:text-fg')}
                    >
                      {SOURCE_TYPE_LABELS[t]}
                    </button>
                  )
                })}
                {types.length === 0 && <span className="text-xs text-fg-subtle">(all)</span>}
              </div>
            </form>
          </CardBody>
        </Card>

        <AnimatePresence mode="wait">
          {search.isPending ? (
            <motion.div key="loading" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-3">
              {Array.from({ length: 3 }, (_, i) => (
                <Skeleton key={i} className="h-36 rounded-xl" />
              ))}
            </motion.div>
          ) : data ? (
            <motion.div key={data.query} initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-4">
              <Card>
                <CardBody className="space-y-3">
                  {data.rewrittenQueries.length > 0 && (
                    <div>
                      <h3 className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">
                        <Wand2 className="size-3.5" /> Query rewrites
                      </h3>
                      <div className="flex flex-wrap gap-1.5">
                        {data.rewrittenQueries.map((q, i) => (
                          <motion.span key={i} initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1, transition: { delay: i * 0.05 } }} className="rounded-lg bg-surface-2 px-2.5 py-1 text-xs text-fg-muted">
                            {q}
                          </motion.span>
                        ))}
                      </div>
                    </div>
                  )}
                  {timings.length > 0 && (
                    <div>
                      <h3 className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">
                        <Gauge className="size-3.5" /> Timings {totalMs ? <span className="tabular text-fg-muted">· {Math.round(totalMs)} ms</span> : null}
                      </h3>
                      <div className="flex flex-wrap gap-x-4 gap-y-1">
                        {timings.map(([key, ms]) => (
                          <span key={key} className="text-xs text-fg-muted">
                            {key} <span className="font-semibold tabular text-fg">{ms.toFixed(ms < 10 ? 1 : 0)} ms</span>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </CardBody>
              </Card>
              {data.results.length === 0 ? (
                <EmptyState icon={<Search />} title="No matching chunks" description="Try different words, or add documents to your knowledge base." />
              ) : (
                <ol className="space-y-3" aria-label="Retrieved chunks">
                  {data.results.map((r, i) => (
                    <ResultCard key={r.chunkId} r={r} rank={i + 1} maxima={maxima!} />
                  ))}
                </ol>
              )}
            </motion.div>
          ) : (
            <motion.div key="empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
              <EmptyState icon={<Sparkles />} title="Inspect what the copilot sees" description="Run a query to see query rewrites, hybrid scores (BM25 + dense → RRF → rerank) and timings for each stage." />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <div className="space-y-4">
        <IndexStats />
        <Card>
          <CardHeader title="How retrieval works" />
          <CardBody className="space-y-2 text-[13px] text-fg-muted">
            <p>
              <span className="font-medium text-fg">1. Rewrite</span> — your question is expanded into a few search queries (synonyms without an AI key).
            </p>
            <p>
              <span className="font-medium text-fg">2. Hybrid search</span> — keyword (BM25) and semantic (dense) retrieval run in parallel.
            </p>
            <p>
              <span className="font-medium text-fg">3. Fuse</span> — Reciprocal Rank Fusion merges both lists.
            </p>
            <p>
              <span className="font-medium text-fg">4. Rerank</span> — a language model reorders the top candidates (a heuristic scorer when no AI key is set).
            </p>
          </CardBody>
        </Card>
      </div>
    </div>
  )
}
