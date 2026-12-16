import { useEffect, useState } from 'react'

/** Re-render every `interval` ms with the current time (for live timers). */
export function useNow(interval = 1000, enabled = true) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!enabled) return
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), interval)
    return () => clearInterval(id)
  }, [interval, enabled])
  return now
}
