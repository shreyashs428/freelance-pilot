/** The API's limits for `estimateMinutes`: a whole number of minutes, 0–100,000 (about 69 days). */
export const MAX_ESTIMATE_MINUTES = 100_000

export type EstimateResult = { ok: true; value: number | null } | { ok: false; error: string }

/** Reads an estimate field: empty means no estimate; anything else must be whole minutes within the API's range. */
export function parseEstimate(raw: string): EstimateResult {
  const text = raw.trim()
  if (!text) return { ok: true, value: null }
  const n = Number(text)
  if (!Number.isFinite(n) || n < 0) return { ok: false, error: 'Enter 0 or more minutes' }
  if (!Number.isInteger(n)) return { ok: false, error: 'Use whole minutes' }
  if (n > MAX_ESTIMATE_MINUTES) return { ok: false, error: `At most ${MAX_ESTIMATE_MINUTES.toLocaleString('en-US')} minutes` }
  return { ok: true, value: n }
}
