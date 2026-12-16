import { useEffect, useState } from 'react'
import { toISODate } from '@/lib/format'
import type { ISODate } from '@/types'

/**
 * Today's local date (`YYYY-MM-DD`) that rolls over at midnight, so a page left open overnight does
 * not keep yesterday as "today". Also re-checks when the tab becomes visible or gains focus (timers
 * are throttled or paused while a laptop sleeps).
 */
export function useToday(): ISODate {
  const [today, setToday] = useState<ISODate>(() => toISODate(new Date()))
  useEffect(() => {
    const check = () => setToday(toISODate(new Date()))
    let timer: ReturnType<typeof setTimeout> | undefined
    const schedule = () => {
      const now = new Date()
      const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1)
      timer = setTimeout(() => {
        check()
        schedule()
      }, Math.max(1000, nextMidnight.getTime() - now.getTime()))
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') check()
    }
    check()
    schedule()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', check)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', check)
    }
  }, [])
  return today
}
