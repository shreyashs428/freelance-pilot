import { Activity, Brain, Database, Gauge, ShieldCheck, Timer, Wrench } from 'lucide-react'
import type { ReactNode } from 'react'
import { formatMs, formatNumber } from '@/lib/format'
import { toolLabel } from '@/lib/tools'
import type { RunStats } from '@/types'

function Row({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-2 py-1">
      <span className="mt-0.5 text-fg-subtle [&_svg]:size-3.5" aria-hidden="true">
        {icon}
      </span>
      <dt className="w-24 shrink-0 text-fg-muted">{label}</dt>
      <dd className="min-w-0 flex-1 text-fg">{children}</dd>
    </div>
  )
}

/** Observability panel for one agent run: model, latency, tokens, tool timings, retrieval, guardrails, memory. */
export function RunDetails({ run }: { run: RunStats }) {
  const maxMs = Math.max(1, ...run.tools.map((t) => t.ms))
  const cached = run.cacheReadTokens > 0 ? ` (${formatNumber(run.cacheReadTokens)} cached)` : ''
  return (
    <div className="rounded-lg border border-border bg-surface-2/50 px-3 py-2 text-[11px]" aria-label="Run details">
      <dl>
        <Row icon={<Activity />} label="Model">
          {run.provider ?? 'unknown'}
          {run.model && <span className="text-fg-muted"> · {run.model}</span>}
          {run.outcome !== 'ok' && <span className="text-fg-muted"> · {run.outcome}</span>}
        </Row>
        <Row icon={<Timer />} label="Latency">
          {formatMs(run.latencyMs)} total
          {run.firstTokenMs !== null && <span className="text-fg-muted"> · first token {formatMs(run.firstTokenMs)}</span>}
          <span className="text-fg-muted">
            {' '}
            · {run.steps} {run.steps === 1 ? 'step' : 'steps'}
          </span>
        </Row>
        <Row icon={<Gauge />} label="Tokens">
          {formatNumber(run.inputTokens)} in{cached} · {formatNumber(run.outputTokens)} out
        </Row>
        {run.toolsOffered !== null && (
          <Row icon={<Wrench />} label="Tools offered">
            {run.toolsOffered}
            {run.toolSelection === 'auto' && <span className="text-fg-muted"> · picked for this request</span>}
            {run.toolSelection === 'fallback' && <span className="text-fg-muted"> · all (request was open-ended)</span>}
          </Row>
        )}
        {(run.retrieval.searches > 0 || run.retrieval.ms > 0) && (
          <Row icon={<Database />} label="Retrieval">
            {run.retrieval.searches} {run.retrieval.searches === 1 ? 'search' : 'searches'}
            {run.retrieval.cacheHits > 0 && <span className="text-fg-muted"> · {run.retrieval.cacheHits} from cache</span>}
            {run.retrieval.ms > 0 && <span className="text-fg-muted"> · {formatMs(run.retrieval.ms)}</span>}
          </Row>
        )}
        {(run.memory.used > 0 || run.memory.saved > 0) && (
          <Row icon={<Brain />} label="Memory">
            {run.memory.used} used{run.memory.saved > 0 && <> · {run.memory.saved} saved</>}
          </Row>
        )}
        <Row icon={<ShieldCheck />} label="Guardrails">
          {run.guardrails.flagged === 0 && run.guardrails.blocked === 0 ? (
            <span className="text-fg-muted">No issues</span>
          ) : (
            <>
              {run.guardrails.flagged > 0 && <span>{run.guardrails.flagged} suspicious text fenced</span>}
              {run.guardrails.flagged > 0 && run.guardrails.blocked > 0 && ' · '}
              {run.guardrails.blocked > 0 && <span>{run.guardrails.blocked} unsafe action blocked</span>}
              {run.guardrails.signals.length > 0 && <span className="text-fg-muted"> ({run.guardrails.signals.join(', ').replace(/_/g, ' ')})</span>}
            </>
          )}
        </Row>
      </dl>
      {run.tools.length > 0 && (
        <ol className="mt-1.5 space-y-1 border-t border-border pt-2" aria-label="Tool timings">
          {run.tools.map((t, i) => (
            <li key={`${t.id}-${i}`} className="flex items-center gap-2">
              <span className={t.ok ? 'min-w-0 flex-1 truncate text-fg-muted' : 'min-w-0 flex-1 truncate text-rose-600 dark:text-rose-400'}>{toolLabel(t.name, t.ok ? 'ok' : 'error')}</span>
              <span className="h-1 w-20 overflow-hidden rounded-full bg-surface-3" aria-hidden="true">
                <span className="block h-full rounded-full bg-accent/70" style={{ width: `${Math.max(4, Math.round((t.ms / maxMs) * 100))}%` }} />
              </span>
              <span className="tabular w-12 text-right text-fg-subtle">{formatMs(t.ms)}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
