import { BarChart3 } from 'lucide-react'
import { useState } from 'react'
import { Card, CardHeader, Select, Skeleton } from '@/components/ui'
import { useAiUsage } from '@/features/ai/hooks'
import { formatMs, formatNumber, formatShortDate } from '@/lib/format'
import { toolLabel } from '@/lib/tools'

const RANGES = [
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
]

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-border bg-surface-2/40 px-3 py-2">
      <p className="text-[11px] text-fg-subtle">{label}</p>
      <p className="tabular text-base font-semibold text-fg">{value}</p>
      {hint && <p className="text-[11px] text-fg-subtle">{hint}</p>}
    </div>
  )
}

/** Settings → aggregated agent telemetry: runs, tokens, latency, tools, retrieval cache, guardrails, feedback. */
export function UsageCard() {
  const [days, setDays] = useState(30)
  const usage = useAiUsage(days)
  const u = usage.data
  const maxDay = Math.max(1, ...(u?.byDay ?? []).map((d) => d.runs))

  return (
    <Card>
      <CardHeader
        title="Copilot usage"
        icon={<BarChart3 />}
        description="How the copilot has been working for you, from its own run telemetry."
        action={<Select selectSize="sm" value={String(days)} onChange={(e) => setDays(Number(e.target.value))} options={RANGES} aria-label="Usage period" className="w-36" />}
      />
      <div className="space-y-4 px-4 pb-4 sm:px-5 sm:pb-5">
        {usage.isLoading ? (
          <Skeleton className="h-40" />
        ) : usage.isError || !u ? (
          <p className="text-xs text-rose-600 dark:text-rose-400">Couldn’t load usage.</p>
        ) : u.runs === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-xs text-fg-subtle">No copilot runs in this period yet.</p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat label="Answers" value={formatNumber(u.runs)} hint={`${u.conversations} ${u.conversations === 1 ? 'chat' : 'chats'}`} />
              <Stat label="Tokens" value={formatNumber(u.inputTokens + u.outputTokens)} hint={`${formatNumber(u.outputTokens)} generated`} />
              <Stat label="Avg response" value={formatMs(u.avgLatencyMs)} hint={`p95 ${formatMs(u.p95LatencyMs)}`} />
              <Stat label="First token" value={u.avgFirstTokenMs === null ? '—' : formatMs(u.avgFirstTokenMs)} hint={`${u.avgSteps} steps avg`} />
            </div>
            <div aria-label={`Answers per day, last ${u.days} days`} role="img" className="flex h-16 items-end gap-px">
              {u.byDay.map((d) => (
                <div key={d.date} title={`${formatShortDate(d.date)}: ${d.runs} ${d.runs === 1 ? 'answer' : 'answers'}`} className="flex-1 rounded-t-sm bg-accent/70" style={{ height: `${d.runs ? Math.max(6, (d.runs / maxDay) * 100) : 2}%`, opacity: d.runs ? 1 : 0.25 }} />
              ))}
            </div>
            <dl className="grid grid-cols-1 gap-x-6 gap-y-1.5 text-xs sm:grid-cols-2">
              <div className="flex justify-between gap-2">
                <dt className="text-fg-muted">Tool calls</dt>
                <dd className="tabular">
                  {formatNumber(u.toolCalls)}
                  {u.toolErrors > 0 && <span className="text-fg-subtle"> · {u.toolErrors} failed</span>}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-fg-muted">Error rate</dt>
                <dd className="tabular">{u.errorRate}%</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-fg-muted">Knowledge searches</dt>
                <dd className="tabular">
                  {u.retrieval.searches}
                  {u.retrieval.searches > 0 && <span className="text-fg-subtle"> · {u.retrieval.cacheHitRate}% cached</span>}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-fg-muted">Feedback</dt>
                <dd className="tabular">
                  👍 {u.feedback.up} · 👎 {u.feedback.down}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-fg-muted">Guardrails</dt>
                <dd className="tabular">
                  {u.guardrails.flagged} fenced · {u.guardrails.blocked} blocked
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-fg-muted">Memories used / saved</dt>
                <dd className="tabular">
                  {u.memory.used} / {u.memory.saved}
                </dd>
              </div>
            </dl>
            {u.topTools.length > 0 && (
              <div>
                <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-fg-subtle">Most used tools</h3>
                <ul className="space-y-1 text-xs">
                  {u.topTools.slice(0, 5).map((t) => (
                    <li key={t.name} className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-fg-muted">{toolLabel(t.name, 'ok')}</span>
                      <span className="tabular text-fg">{t.calls}×</span>
                      <span className="tabular w-14 text-right text-fg-subtle">{formatMs(t.avgMs)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {u.byProvider.length > 1 && (
              <p className="text-[11px] text-fg-subtle">
                {u.byProvider.map((p) => `${p.provider}: ${p.runs} (${formatMs(p.avgLatencyMs)} avg)`).join(' · ')}
              </p>
            )}
          </>
        )}
      </div>
    </Card>
  )
}
