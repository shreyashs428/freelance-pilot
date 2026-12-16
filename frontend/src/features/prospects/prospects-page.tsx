import { Columns3, Plus, Search, Table2 } from 'lucide-react'
import { useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Page, PageHeader } from '@/components/page'
import { SavedViewsBar } from '@/features/views/saved-views-bar'
import { Button, Input, Select, Tabs } from '@/components/ui'
import { useDebounce } from '@/hooks/use-debounce'
import { SOURCE_LABELS } from '@/lib/constants'
import { formatCurrency } from '@/lib/format'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import { PROSPECT_SOURCES, type ProspectFilters, type ProspectSource } from '@/types'
import { useProspects } from './hooks'
import { PipelineBoard } from './pipeline-board'
import { ProspectTable } from './prospect-table'

export default function ProspectsPage() {
  const [params, setParams] = useSearchParams()
  const view = params.get('view') === 'table' ? 'table' : 'board'
  const qRaw = params.get('q') ?? ''
  const source = (params.get('source') ?? '') as ProspectSource | ''
  const q = useDebounce(qRaw.trim(), 250)
  const filters: ProspectFilters = useMemo(() => ({ q: q || undefined, source: source || undefined }), [q, source])
  const prospects = useProspects(filters)
  const openCreate = useUiStore((s) => s.openCreate)
  const currency = useAuthStore((s) => s.user?.currency ?? 'USD')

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

  const stats = useMemo(() => {
    const list = prospects.data ?? []
    const open = list.filter((p) => p.stage !== 'won' && p.stage !== 'lost')
    return {
      open: open.length,
      value: open.reduce((s, p) => s + p.value, 0),
      weighted: open.reduce((s, p) => s + (p.value * p.probability) / 100, 0),
    }
  }, [prospects.data])

  return (
    <Page title="Prospects" wide>
      <PageHeader
        title="Prospects"
        description={
          prospects.data ? (
            <span className="tabular">
              {stats.open} open deals · {formatCurrency(stats.value, currency)} pipeline · {formatCurrency(stats.weighted, currency)} weighted
            </span>
          ) : (
            'Your client pipeline, from first touch to signed.'
          )
        }
        actions={
          <>
            <Tabs
              label="View"
              value={view}
              onChange={(v) => set('view', v === 'board' ? '' : v)}
              items={[
                { value: 'board', label: 'Pipeline', icon: <Columns3 /> },
                { value: 'table', label: 'Table', icon: <Table2 /> },
              ]}
            />
            <Button variant="primary" leftIcon={<Plus />} onClick={() => openCreate('prospect')}>
              New prospect
            </Button>
          </>
        }
      />
      <SavedViewsBar scope="prospects" className="mb-3" />
      <div className="mb-4 flex flex-wrap items-center gap-2" role="search" aria-label="Filter prospects">
        <Input inputSize="sm" leftIcon={<Search />} value={qRaw} onChange={(e) => set('q', e.target.value)} placeholder="Search name, company, email…" aria-label="Search prospects" className="w-full sm:w-72" />
        <Select
          selectSize="sm"
          aria-label="Filter by source"
          value={source}
          onChange={(e) => set('source', e.target.value)}
          placeholder="All sources"
          options={PROSPECT_SOURCES.map((s) => ({ value: s, label: SOURCE_LABELS[s] }))}
          className="w-full sm:w-44"
        />
      </div>
      {prospects.isError ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-4 text-sm text-rose-600 dark:text-rose-400">
          Couldn’t load prospects. <button className="underline" onClick={() => prospects.refetch()}>Try again</button>
        </p>
      ) : view === 'board' ? (
        <PipelineBoard prospects={prospects.data ?? []} filters={filters} loading={prospects.isLoading} />
      ) : (
        <ProspectTable prospects={prospects.data ?? []} loading={prospects.isLoading} />
      )}
    </Page>
  )
}
