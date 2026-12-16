/** "62%", or "—" before any deal was won or lost (0% would read as "every deal was lost"). */
export function formatWinRate(rate: number | null, animated: number = rate ?? 0) {
  return rate === null ? '—' : `${Math.round(animated)}%`
}
