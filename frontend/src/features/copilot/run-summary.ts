import { formatMs, formatNumber } from '@/lib/format'
import type { RunStats } from '@/types'

/** One-line summary shown in the message footer, e.g. "Claude · 2.4 s · 1,830 tokens". */
export function runSummary(run: RunStats): string {
  const parts: string[] = []
  if (run.provider) parts.push(run.provider.charAt(0).toUpperCase() + run.provider.slice(1))
  parts.push(formatMs(run.latencyMs))
  const tokens = run.inputTokens + run.outputTokens
  if (tokens) parts.push(`${formatNumber(tokens)} tokens`)
  return parts.join(' · ')
}
