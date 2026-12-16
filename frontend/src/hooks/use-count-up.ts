import { useEffect, useRef, useState } from 'react'
import { usePrefersReducedMotion } from '@/hooks/use-media-query'

/** Animate a number from its previous value to `target` (ease-out cubic). */
export function useCountUp(target: number, duration = 900) {
  const reduced = usePrefersReducedMotion()
  const [value, setValue] = useState(reduced ? target : 0)
  const fromRef = useRef(reduced ? target : 0)

  useEffect(() => {
    if (reduced || typeof requestAnimationFrame === 'undefined') {
      fromRef.current = target
      setValue(target)
      return
    }
    const from = fromRef.current
    const start = performance.now()
    let raf = 0
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / duration)
      const eased = 1 - Math.pow(1 - p, 3)
      const v = from + (target - from) * eased
      setValue(v)
      if (p < 1) raf = requestAnimationFrame(tick)
      else fromRef.current = target
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      fromRef.current = target
    }
  }, [target, duration, reduced])

  return value
}
