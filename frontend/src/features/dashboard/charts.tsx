import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { axisProps, ChartTooltip } from '@/components/chart-tooltip'
import { STAGE_META } from '@/lib/constants'
import { formatCurrency, formatDuration, parseISODate } from '@/lib/format'
import type { DashboardData } from '@/types'

export function PipelineChart({ data, currency }: { data: DashboardData['prospects']['byStage']; currency: string }) {
  const rows = data.map((d) => ({ ...d, label: STAGE_META[d.stage]?.label ?? d.stage, fill: STAGE_META[d.stage]?.hex ?? '#6366f1' }))
  const max = Math.max(1, ...rows.map((r) => r.value))
  return (
    <div role="img" aria-label={`Pipeline by stage: ${rows.map((r) => `${r.label} ${r.count} deals ${formatCurrency(r.value, currency)}`).join(', ')}`} className="space-y-2.5">
      {rows.map((r, i) => (
        <div key={r.stage} className="grid grid-cols-[88px_1fr_auto] items-center gap-3 text-xs">
          <span className="truncate font-medium text-fg-muted">{r.label}</span>
          <div className="h-6 overflow-hidden rounded-md bg-surface-2">
            <div
              className="flex h-full items-center rounded-md px-2 text-[10px] font-semibold text-white transition-[width] duration-700 ease-out"
              style={{ width: `${Math.max(r.value ? 6 : 0, (r.value / max) * 100)}%`, background: `linear-gradient(90deg, ${r.fill}cc, ${r.fill})`, transitionDelay: `${i * 60}ms` }}
            >
              {r.count > 0 && <span className="tabular">{r.count}</span>}
            </div>
          </div>
          <span className="w-16 text-right font-semibold tabular">{formatCurrency(r.value, currency, { compact: true })}</span>
        </div>
      ))}
    </div>
  )
}

export function RevenueChart({ won, paid, currency }: { won: DashboardData['revenue']['wonByMonth']; paid?: DashboardData['revenue']['paidByMonth']; currency: string }) {
  const paidBy = new Map((paid ?? []).map((p) => [p.month, p.value]))
  const rows = won.map((d) => ({ month: d.month, won: d.value, paid: paidBy.get(d.month) ?? 0, label: parseISODate(`${d.month}-01`).toLocaleDateString(undefined, { month: 'short' }) }))
  const showPaid = !!paid
  return (
    <div>
      <div
        className="h-48"
        role="img"
        aria-label={`Revenue by month: ${rows.map((r) => `${r.label} won ${formatCurrency(r.won, currency)}${showPaid ? `, collected ${formatCurrency(r.paid, currency)}` : ''}`).join('; ')}`}
      >
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={rows} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
            <defs>
              <linearGradient id="revFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#8b5cf6" stopOpacity={0.35} />
                <stop offset="100%" stopColor="#8b5cf6" stopOpacity={0} />
              </linearGradient>
              <linearGradient id="paidFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#10b981" stopOpacity={0.3} />
                <stop offset="100%" stopColor="#10b981" stopOpacity={0} />
              </linearGradient>
              <linearGradient id="revStroke" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#6366f1" />
                <stop offset="100%" stopColor="#a855f7" />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
            <XAxis dataKey="label" {...axisProps} />
            <YAxis {...axisProps} width={48} tickFormatter={(v: number) => formatCurrency(v, currency, { compact: true })} />
            <Tooltip cursor={{ stroke: 'var(--border-strong)' }} content={<ChartTooltip showNames={showPaid} format={(v) => formatCurrency(v, currency)} />} />
            <Area name="Won" type="monotone" dataKey="won" stroke="url(#revStroke)" strokeWidth={2.5} fill="url(#revFill)" animationDuration={900} activeDot={{ r: 4, strokeWidth: 0, fill: '#8b5cf6' }} />
            {showPaid && <Area name="Collected" type="monotone" dataKey="paid" stroke="#10b981" strokeWidth={2} strokeDasharray="4 3" fill="url(#paidFill)" animationDuration={1100} activeDot={{ r: 4, strokeWidth: 0, fill: '#10b981' }} />}
          </AreaChart>
        </ResponsiveContainer>
      </div>
      {showPaid && (
        <div className="mt-1 flex items-center justify-center gap-4 text-[11px] text-fg-subtle">
          <span className="flex items-center gap-1.5">
            <span className="h-0.5 w-3 rounded-full bg-gradient-to-r from-indigo-500 to-violet-500" /> Deals won
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-0.5 w-3 rounded-full bg-emerald-500" /> Invoices collected
          </span>
        </div>
      )}
    </div>
  )
}

export function TimeChart({ data }: { data: DashboardData['time']['byDay'] }) {
  const rows = data.map((d) => ({ ...d, hours: +(d.minutes / 60).toFixed(2), label: parseISODate(d.date).toLocaleDateString(undefined, { weekday: 'short' }) }))
  return (
    <div className="h-48" role="img" aria-label={`Time tracked last 7 days: ${rows.map((r) => `${r.label} ${formatDuration(r.minutes)}`).join(', ')}`}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ top: 8, right: 4, left: -24, bottom: 0 }}>
          <defs>
            <linearGradient id="dashTime" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#38bdf8" />
              <stop offset="100%" stopColor="#6366f1" />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
          <XAxis dataKey="label" {...axisProps} />
          <YAxis {...axisProps} allowDecimals={false} unit="h" />
          <Tooltip cursor={{ fill: 'var(--accent-soft)' }} content={<ChartTooltip format={(v) => formatDuration(v * 60)} />} />
          <Bar dataKey="hours" radius={[6, 6, 2, 2]} maxBarSize={36} animationDuration={700}>
            {rows.map((r, i) => (
              <Cell key={r.date} fill="url(#dashTime)" fillOpacity={i === rows.length - 1 ? 1 : 0.7} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}
