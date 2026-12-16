/** Parses the goal input: '' clears the goal, otherwise a positive amount. */
export function parseGoal(raw: string): { ok: true; value: number | null } | { ok: false; error: string } {
  const s = raw.trim().replace(/[,\s]/g, '')
  if (s === '') return { ok: true, value: null }
  const n = Number(s)
  if (!Number.isFinite(n) || n < 1) return { ok: false, error: 'Enter an amount of at least 1, or leave it empty for no goal' }
  if (n > 100_000_000) return { ok: false, error: 'That goal is too large' }
  return { ok: true, value: Math.round(n * 100) / 100 }
}
