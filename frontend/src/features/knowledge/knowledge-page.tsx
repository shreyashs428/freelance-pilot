import { BookOpenText, FlaskConical, FolderKanban, LayoutGrid, List, Plus, Search, UserRound } from 'lucide-react'
import { useMemo } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Page, PageHeader } from '@/components/page'
import { ShowMore } from '@/components/show-more'
import { useProgressiveList } from '@/hooks/use-progressive-list'
import { Stagger, StaggerItem } from '@/components/motion'
import { Badge, Button, Card, EmptyState, Input, Select, Skeleton, Tabs, Tag } from '@/components/ui'
import { useAiEnabled } from '@/features/ai/hooks'
import { useDebounce } from '@/hooks/use-debounce'
import { KIND_META } from '@/lib/constants'
import { formatRelativeTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useUiStore } from '@/stores/ui'
import { KNOWLEDGE_KINDS, type KnowledgeDocSummary, type KnowledgeKind } from '@/types'
import { useKnowledge } from './hooks'
import { RetrievalPlayground } from './retrieval-playground'
import { UploadDropzone } from './upload-dropzone'
import { LoadError } from '@/components/load-error'

function DocCard({ d }: { d: KnowledgeDocSummary }) {
  return (
    <Link to={`/knowledge/${d.id}`} className="block h-full rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <Card interactive className="flex h-full flex-col p-4">
        <div className="flex items-center justify-between gap-2">
          <Badge className={KIND_META[d.kind].className}>{KIND_META[d.kind].label}</Badge>
          <span className="text-[11px] tabular text-fg-subtle">{d.wordCount.toLocaleString()} words</span>
        </div>
        <h3 className="mt-3 line-clamp-2 text-[15px] font-semibold leading-snug tracking-tight">{d.title}</h3>
        <p className="mt-1.5 line-clamp-3 flex-1 text-[13px] leading-relaxed text-fg-muted">{d.excerpt}</p>
        <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px] text-fg-subtle">
          {d.prospectName && (
            <span className="inline-flex items-center gap-1">
              <UserRound className="size-3" />
              {d.prospectName}
            </span>
          )}
          {d.projectName && (
            <span className="inline-flex items-center gap-1">
              <FolderKanban className="size-3" />
              {d.projectName}
            </span>
          )}
          {d.tags.slice(0, 3).map((t) => (
            <Tag key={t}>{t}</Tag>
          ))}
          <span className="ml-auto">Updated {formatRelativeTime(d.updatedAt)}</span>
        </div>
      </Card>
    </Link>
  )
}

function DocRow({ d }: { d: KnowledgeDocSummary }) {
  return (
    <li>
      <Link to={`/knowledge/${d.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2/60">
        <BookOpenText className="size-4 shrink-0 text-fg-subtle" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium">{d.title}</p>
          <p className="truncate text-[11px] text-fg-subtle">{d.excerpt}</p>
        </div>
        <Badge className={cn('hidden sm:inline-flex', KIND_META[d.kind].className)}>{KIND_META[d.kind].label}</Badge>
        <span className="hidden w-24 text-right text-[11px] text-fg-subtle md:block">{formatRelativeTime(d.updatedAt)}</span>
      </Link>
    </li>
  )
}

export default function KnowledgePage() {
  const [params, setParams] = useSearchParams()
  const ai = useAiEnabled()
  const tab = ai && params.get('tab') === 'playground' ? 'playground' : 'docs'
  const layout = params.get('layout') === 'list' ? 'list' : 'grid'
  const qRaw = params.get('q') ?? ''
  const kind = (params.get('kind') ?? '') as KnowledgeKind | ''
  const q = useDebounce(qRaw.trim(), 250)
  const filters = useMemo(() => ({ q: q || undefined, kind: kind || undefined }), [q, kind])
  const docs = useKnowledge(filters)
  const page = useProgressiveList(docs.data ?? [], { pageSize: 48, resetKey: JSON.stringify(filters) })
  const openCreate = useUiStore((s) => s.openCreate)

  const set = (k: string, v: string) =>
    setParams(
      (prev) => {
        const n = new URLSearchParams(prev)
        if (v) n.set(k, v)
        else n.delete(k)
        return n
      },
      { replace: true },
    )

  return (
    <Page title="Knowledge">
      <PageHeader
        title="Knowledge base"
        description="Everything the copilot can retrieve and cite — your proposals, contracts, notes and templates."
        actions={
          <Button variant="primary" leftIcon={<Plus />} onClick={() => openCreate('doc')}>
            New document
          </Button>
        }
      />
      {ai && (
        <Tabs
          variant="underline"
          className="mb-5"
          label="Knowledge sections"
          value={tab}
          onChange={(v) => set('tab', v === 'docs' ? '' : v)}
          items={[
            { value: 'docs', label: 'Documents', icon: <BookOpenText />, count: docs.data?.length },
            { value: 'playground', label: 'Retrieval playground', icon: <FlaskConical /> },
          ]}
        />
      )}
      {tab === 'playground' ? (
        <RetrievalPlayground />
      ) : (
        <div className="space-y-4">
          <UploadDropzone compact />
          <div className="flex flex-wrap items-center gap-2" role="search" aria-label="Filter documents">
            <Input inputSize="sm" leftIcon={<Search />} value={qRaw} onChange={(e) => set('q', e.target.value)} placeholder="Search documents…" aria-label="Search documents" className="w-full sm:w-72" />
            <Select selectSize="sm" aria-label="Filter by kind" value={kind} onChange={(e) => set('kind', e.target.value)} placeholder="All kinds" options={KNOWLEDGE_KINDS.map((k) => ({ value: k, label: KIND_META[k].label }))} className="w-full sm:w-44" />
            <Tabs
              className="ml-auto"
              label="Layout"
              value={layout}
              onChange={(v) => set('layout', v === 'grid' ? '' : v)}
              items={[
                { value: 'grid', label: <span className="sr-only">Grid</span>, icon: <LayoutGrid /> },
                { value: 'list', label: <span className="sr-only">List</span>, icon: <List /> },
              ]}
            />
          </div>
          {docs.isLoading ? (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {Array.from({ length: 6 }, (_, i) => (
                <Skeleton key={i} className="h-44 rounded-xl" />
              ))}
            </div>
          ) : docs.isError && !docs.data ? (
            <LoadError what="your documents" error={docs.error} onRetry={() => docs.refetch()} />
          ) : (docs.data ?? []).length === 0 ? (
            <Card>
              <EmptyState
                icon={<BookOpenText />}
                title={q || kind ? 'No documents match' : 'Your knowledge base is empty'}
                description="Add proposals, rate cards, case studies or meeting notes. The copilot retrieves and cites them in answers."
                action={
                  <Button variant="primary" leftIcon={<Plus />} onClick={() => openCreate('doc')}>
                    Write a document
                  </Button>
                }
              />
            </Card>
          ) : layout === 'grid' ? (
            <Stagger key={`${q}-${kind}`} className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {page.visible.map((d) => (
                <StaggerItem key={d.id}>
                  <DocCard d={d} />
                </StaggerItem>
              ))}
            </Stagger>
          ) : (
            <Card>
              <ul className="divide-y divide-border">
                {page.visible.map((d) => (
                  <DocRow key={d.id} d={d} />
                ))}
              </ul>
            </Card>
          )}
          <ShowMore list={page} pageSize={48} noun="documents" />
        </div>
      )}
    </Page>
  )
}
