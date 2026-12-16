import type { ReactNode } from 'react'

interface Payload {
  value?: number | string
  name?: string | number
  color?: string
  payload?: Record<string, unknown>
}

/** Recharts custom tooltip styled like the rest of the UI. */
export function ChartTooltip({
  active,
  payload,
  label,
  format,
  labelFormat,
  showNames,
}: {
  active?: boolean
  payload?: Payload[]
  label?: string | number
  format: (v: number) => ReactNode
  labelFormat?: (l: string) => ReactNode
  /** Prefix each value with its series name (for multi-series charts). */
  showNames?: boolean
}) {
  if (!active || !payload?.length) return null
  return (
    <div className="glass rounded-lg border border-border px-3 py-2 text-xs shadow-pop">
      <div className="mb-0.5 font-medium text-fg">{labelFormat ? labelFormat(String(label)) : label}</div>
      {payload.map((p, i) => (
        <div key={i} className="flex items-center gap-2 text-fg-muted">
          <span className="size-2 rounded-full" style={{ background: p.color }} />
          {showNames && p.name !== undefined && <span>{p.name}</span>}
          <span className="font-semibold tabular text-fg">{format(Number(p.value ?? 0))}</span>
        </div>
      ))}
    </div>
  )
}

export const axisProps = {
  stroke: 'var(--fg-subtle)',
  fontSize: 11,
  tickLine: false,
  axisLine: false,
} as const
