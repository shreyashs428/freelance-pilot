import { ArrowRight, CalendarRange, ChartNoAxesCombined, Clock, Gauge, Snowflake, Sparkles, Target, TrendingUp, Trophy } from 'lucide-react'
import { motion } from 'motion/react'
import { useMemo } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { axisProps, ChartTooltip } from '@/components/chart-tooltip'
import { ease, Stagger, StaggerItem } from '@/components/motion'
import { Page, PageHeader } from '@/components/page'
import { Button, Card, CardBody, CardHeader, EmptyState, Skeleton, Tabs } from '@/components/ui'
import { useAiEnabled } from '@/features/ai/hooks'
import { useChatStore } from '@/features/copilot/chat-store'
import { StatCard } from '@/features/dashboard/stat-card'
import { usePipelineAnalytics } from '@/features/prospects/hooks'
import { StaleBadge, StagePill } from '@/features/prospects/prospect-badges'
import { SOURCE_LABELS, STAGE_META } from '@/lib/constants'
import { formatCurrency } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import type { PipelineAnalytics } from '@/types'
import { biggestDrop, bottleneck, forecastRows, funnelWidths, pct } from './pipeline-math'

const WINDOWS = [
  { value: '3', label: '3 mo' },
  { value: '6', label: '6 mo' },
  { value: '12', label: '12 mo' },
]

function Funnel({ a }: { a: PipelineAnalytics }) {
  const widths = funnelWidths(a.funnel)
  const drop = biggestDrop(a.funnel)
  return (
    <div className="space-y-1.5" role="list" aria-label="Conversion funnel">
      {a.funnel.map((s, i) => (
        <div key={s.stage} role="listitem" className="grid grid-cols-[84px_1fr_64px] items-center gap-3 text-xs" data-stage={s.stage}>
          <span className="truncate font-medium text-fg-muted">{STAGE_META[s.stage].label}</span>
          <div className="relative flex h-8 justify-center">
            <motion.div
              className="flex h-full items-center justify-center rounded-md text-[11px] font-semibold text-white"
              style={{ background: `linear-gradient(90deg, ${STAGE_META[s.stage].hex}bb, ${STAGE_META[s.stage].hex})` }}
              initial={{ width: 0 }}
              animate={{ width: `${widths[i]}%` }}
              transition={{ duration: 0.7, delay: i * 0.07, ease }}
            >
              {s.reached > 0 && <span className="tabular">{s.reached}</span>}
            </motion.div>
          </div>
          <span className={cn('text-right tabular', drop?.stage === s.stage ? 'font-semibold text-rose-600 dark:text-rose-400' : 'text-fg-subtle')} title="Share of the previous stage that reached this one">
            {s.conversion === null ? '' : pct(s.conversion)}
          </span>
        </div>
      ))}
      {drop && (
        <p className="pt-2 text-[12px] text-fg-subtle">
          Biggest drop-off: <span className="font-medium text-fg">{STAGE_META[drop.stage].label}</span> ({pct(drop.conversion)} of deals get there).
        </p>
      )}
    </div>
  )
}

function Velocity({ a }: { a: PipelineAnalytics }) {
  const slow = bottleneck(a.velocity)
  const max = Math.max(1, ...a.velocity.map((v) => Math.max(v.avgDays ?? 0, v.openAvgDays ?? 0)))
  return (
    <div className="space-y-3">
      {a.velocity.map((v, i) => (
        <div key={v.stage} className="space-y-1" data-velocity={v.stage}>
          <div className="flex items-center justify-between text-xs">
            <span className={cn('font-medium', slow?.stage === v.stage ? 'text-amber-700 dark:text-amber-300' : 'text-fg-muted')}>
              {STAGE_META[v.stage].label}
              {slow?.stage === v.stage && <span className="ml-1.5 rounded bg-amber-500/15 px-1 text-[10px] uppercase tracking-wide">bottleneck</span>}
            </span>
            <span className="tabular text-fg-subtle">
              {v.avgDays === null ? 'no history' : `${v.avgDays} d avg`}
              {v.openDeals > 0 && ` · ${v.openDeals} open, ${v.openAvgDays ?? 0} d`}
            </span>
          </div>
          <div className="relative h-2 overflow-hidden rounded-full bg-surface-2">
            <motion.div
              className="absolute inset-y-0 left-0 rounded-full"
              style={{ background: STAGE_META[v.stage].hex }}
              initial={{ width: 0 }}
              animate={{ width: `${((v.avgDays ?? 0) / max) * 100}%` }}
              transition={{ duration: 0.6, delay: i * 0.06, ease }}
            />
            {v.openAvgDays !== null && (
              <motion.span
                className="absolute inset-y-0 w-0.5 bg-fg"
                initial={{ left: 0, opacity: 0 }}
                animate={{ left: `${(v.openAvgDays / max) * 100}%`, opacity: 0.7 }}
                transition={{ duration: 0.6, delay: 0.2 + i * 0.06 }}
                title="Average age of open deals in this stage"
              />
            )}
          </div>
        </div>
      ))}
      <p className="text-[11px] text-fg-subtle">Bars: average days deals spent in the stage before moving on. Marker: how long today’s open deals have been there.</p>
    </div>
  )
}

function Forecast({ a, currency }: { a: PipelineAnalytics; currency: string }) {
  const rows = forecastRows(a.forecast.months)
  const un = a.forecast.unscheduled
  return (
    <div>
      <div className="h-56" role="img" aria-label={`Revenue forecast: ${rows.map((r) => `${r.label} ${formatCurrency(r.weighted + r.won, currency)} expected`).join('; ')}`}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
            <XAxis dataKey="label" {...axisProps} />
            <YAxis {...axisProps} width={52} tickFormatter={(v: number) => formatCurrency(v, currency, { compact: true })} />
            <Tooltip cursor={{ fill: 'var(--surface-2)' }} content={<ChartTooltip showNames format={(v) => formatCurrency(v, currency)} />} />
            <Bar name="Won" dataKey="won" stackId="f" fill="#10b981" radius={[0, 0, 0, 0]} animationDuration={800} />
            <Bar name="Weighted" dataKey="weighted" stackId="f" fill="#6366f1" animationDuration={900} />
            <Bar name="Best case" dataKey="upside" stackId="f" fill="#a5b4fc" fillOpacity={0.45} radius={[4, 4, 0, 0]} animationDuration={1000} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-center gap-4 text-[11px] text-fg-subtle">
        <span className="flex items-center gap-1.5">
          <span className="size-2 rounded-sm bg-emerald-500" /> Won this month
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2 rounded-sm bg-indigo-500" /> Weighted by probability
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2 rounded-sm bg-indigo-300/60" /> Best case
        </span>
      </div>
      {(un.deals > 0 || rows[0]?.overdueDeals > 0) && (
        <p className="mt-3 rounded-lg bg-surface-2/60 px-3 py-2 text-[12px] text-fg-muted">
          {rows[0]?.overdueDeals > 0 && <>{rows[0].overdueDeals} overdue deal{rows[0].overdueDeals > 1 ? 's are' : ' is'} counted in this month. </>}
          {un.deals > 0 && (
            <>
              {un.deals} open deal{un.deals > 1 ? 's have' : ' has'} no close date ({formatCurrency(un.value, currency)}): set one to include {un.deals > 1 ? 'them' : 'it'}.
            </>
          )}
        </p>
      )}
    </div>
  )
}

export default function PipelinePage() {
  const [params, setParams] = useSearchParams()
  const months = Number(params.get('months') ?? 6) || 6
  const analytics = usePipelineAnalytics(months)
  const currency = useAuthStore((s) => s.user?.currency ?? 'USD')
  const ai = useAiEnabled()
  const a = analytics.data
  const money = (v: number) => formatCurrency(v, currency, { compact: v >= 100_000 })
  const topSource = useMemo(() => a?.bySource.find((s) => s.won > 0), [a])

  const askCopilot = () => {
    useUiStore.getState().setCopilot(true)
    void useChatStore.getState().send('Analyse my sales pipeline: where do deals get stuck, which lead sources work best, and what should I do this week to hit the forecast?', { page: '/pipeline' })
  }

  return (
    <Page title="Pipeline insights" wide>
      <PageHeader
        eyebrow={
          <Link to="/prospects" className="hover:text-fg">
            Prospects
          </Link>
        }
        title="Pipeline insights"
        description="Conversion, velocity and a probability-weighted forecast from your live pipeline."
        actions={
          <>
            <Tabs label="Analysis window" value={String(months)} onChange={(v) => setParams((p) => ({ ...Object.fromEntries(p), months: v }), { replace: true })} items={WINDOWS} />
            {ai && (
              <Button variant="subtle" leftIcon={<Sparkles />} onClick={askCopilot}>
                Ask Copilot
              </Button>
            )}
          </>
        }
      />
      {analytics.isError ? (
        <EmptyState icon={<ChartNoAxesCombined />} title="Couldn’t load insights" action={<Button onClick={() => analytics.refetch()}>Try again</Button>} />
      ) : !a ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-28 rounded-xl" />
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Skeleton className="h-72 rounded-xl" />
            <Skeleton className="h-72 rounded-xl" />
          </div>
        </div>
      ) : (
        <Stagger className="space-y-4">
          <StaggerItem className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <StatCard label="Open pipeline" value={a.summary.pipelineValue} format={money} icon={<Target />} tone="accent" hint={`${a.summary.openDeals} deals · ${money(a.summary.weightedValue)} weighted`} />
            <StatCard label="Win rate" value={a.summary.winRate ?? 0} format={(v) => (a.summary.winRate === null ? '—' : `${Math.round(v)}%`)} icon={<Trophy />} tone="success" hint={`${a.summary.won} won · ${a.summary.lost} lost`} />
            <StatCard label="Forecast, next 90 days" value={a.summary.weightedNext90Days} format={money} icon={<TrendingUp />} hint="Weighted by probability" />
            <StatCard label="Avg deal size" value={a.summary.avgDealSize ?? 0} format={(v) => (a.summary.avgDealSize === null ? '—' : money(v))} icon={<Gauge />} hint={`Won in the last ${a.months} months`} />
            <StatCard
              label="Sales cycle"
              value={a.summary.avgCycleDays ?? 0}
              format={(v) => (a.summary.avgCycleDays === null ? '—' : `${Math.round(v)} days`)}
              icon={<Clock />}
              hint="From first touch to won"
            />
          </StaggerItem>

          <div className="grid gap-4 lg:grid-cols-2">
            <StaggerItem>
              <Card className="h-full">
                <CardHeader title="Conversion funnel" description={`Deals created since ${a.from}, by the furthest stage they reached`} />
                <CardBody>
                  <Funnel a={a} />
                </CardBody>
              </Card>
            </StaggerItem>
            <StaggerItem>
              <Card className="h-full">
                <CardHeader title="Revenue forecast" description="From expected close dates" action={<CalendarRange className="size-4 text-fg-subtle" />} />
                <CardBody>
                  <Forecast a={a} currency={currency} />
                </CardBody>
              </Card>
            </StaggerItem>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <StaggerItem>
              <Card className="h-full">
                <CardHeader title="Stage velocity" description="Where deals wait" />
                <CardBody>
                  <Velocity a={a} />
                </CardBody>
              </Card>
            </StaggerItem>
            <StaggerItem className="lg:col-span-2">
              <Card className="h-full">
                <CardHeader title="Lead sources" description={topSource ? `${SOURCE_LABELS[topSource.source]} brings the most revenue` : 'Win rate and revenue by channel'} />
                <CardBody className="overflow-x-auto pt-0">
                  <table className="w-full min-w-[480px] text-[13px]">
                    <thead className="text-left text-[11px] uppercase tracking-wider text-fg-subtle">
                      <tr>
                        <th scope="col" className="py-2 font-semibold">
                          Source
                        </th>
                        <th scope="col" className="py-2 text-right font-semibold">
                          Deals
                        </th>
                        <th scope="col" className="py-2 pl-4 font-semibold">
                          Win rate
                        </th>
                        <th scope="col" className="py-2 text-right font-semibold">
                          Won
                        </th>
                        <th scope="col" className="py-2 text-right font-semibold">
                          Open
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {a.bySource.map((s, i) => (
                        <tr key={s.source} className="border-t border-border" data-source={s.source}>
                          <td className="py-2 font-medium">{SOURCE_LABELS[s.source]}</td>
                          <td className="py-2 text-right tabular text-fg-muted">{s.deals}</td>
                          <td className="py-2 pl-4">
                            <span className="flex items-center gap-2">
                              <span className="h-1.5 w-20 overflow-hidden rounded-full bg-surface-2">
                                <motion.span className="block h-full rounded-full bg-emerald-500" initial={{ width: 0 }} animate={{ width: `${s.winRate ?? 0}%` }} transition={{ duration: 0.6, delay: i * 0.05 }} />
                              </span>
                              <span className="tabular text-xs text-fg-muted">{pct(s.winRate)}</span>
                            </span>
                          </td>
                          <td className="py-2 text-right font-medium tabular">{formatCurrency(s.wonValue, currency)}</td>
                          <td className="py-2 text-right tabular text-fg-muted">{formatCurrency(s.pipelineValue, currency)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </CardBody>
              </Card>
            </StaggerItem>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <StaggerItem className="lg:col-span-2">
              <Card className="h-full">
                <CardHeader
                  title="Going cold"
                  description={a.staleDeals.length ? `${a.staleDeals.length} deals · ${formatCurrency(a.summary.staleValue, currency)} at risk` : 'Every open deal has recent activity'}
                  action={
                    a.staleDeals.length > 0 && (
                      <Link to="/prospects?stale=true&view=table" className="inline-flex items-center gap-1 text-xs text-accent hover:underline">
                        View all <ArrowRight className="size-3" />
                      </Link>
                    )
                  }
                />
                <CardBody className="pt-1">
                  {a.staleDeals.length === 0 ? (
                    <EmptyState icon={<Snowflake />} title="Nothing going cold" description="Great follow-through." className="py-6" />
                  ) : (
                    <ul className="divide-y divide-border">
                      {a.staleDeals.slice(0, 8).map((d, i) => (
                        <motion.li key={d.id} initial={{ opacity: 0, x: -4 }} animate={{ opacity: 1, x: 0, transition: { delay: i * 0.04 } }}>
                          <Link to={`/prospects/${d.id}`} className="flex items-center gap-3 rounded-lg px-1 py-2 hover:bg-surface-2/60">
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[13px] font-medium">{d.name}</span>
                              <span className="block truncate text-[11px] text-fg-subtle">{d.company ?? '—'}</span>
                            </span>
                            <StagePill stage={d.stage} className="hidden sm:inline-flex" />
                            <StaleBadge stale={d} />
                            <span className="w-20 text-right text-[13px] font-semibold tabular">{formatCurrency(d.value, currency, { compact: true })}</span>
                          </Link>
                        </motion.li>
                      ))}
                    </ul>
                  )}
                </CardBody>
              </Card>
            </StaggerItem>
            <StaggerItem>
              <Card className="h-full">
                <CardHeader title="Why deals are lost" />
                <CardBody className="space-y-2.5">
                  {a.lostReasons.length === 0 ? (
                    <p className="text-[13px] text-fg-subtle">No lost deals in this window.</p>
                  ) : (
                    a.lostReasons.map((r, i) => {
                      const max = Math.max(...a.lostReasons.map((x) => x.count))
                      return (
                        <div key={r.reason} className="space-y-1">
                          <div className="flex justify-between gap-2 text-xs">
                            <span className="truncate text-fg-muted">{r.reason}</span>
                            <span className="shrink-0 tabular text-fg-subtle">
                              {r.count} · {formatCurrency(r.value, currency, { compact: true })}
                            </span>
                          </div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-surface-2">
                            <motion.div className="h-full rounded-full bg-rose-500/80" initial={{ width: 0 }} animate={{ width: `${(r.count / max) * 100}%` }} transition={{ duration: 0.6, delay: i * 0.06 }} />
                          </div>
                        </div>
                      )
                    })
                  )}
                </CardBody>
              </Card>
            </StaggerItem>
          </div>
        </Stagger>
      )}
    </Page>
  )
}
