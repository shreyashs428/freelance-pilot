import { useCallback, useLayoutEffect, useState, type RefObject } from 'react'

export type Placement = 'top' | 'bottom' | 'bottom-start' | 'bottom-end' | 'top-start' | 'right' | 'left'

export interface FloatingPos {
  top: number
  left: number
  placement: Placement
}

const GAP = 6
const MARGIN = 8

/** Fixed-position coordinates for a floating element anchored to a trigger, flipped/clamped to the viewport. */
export function useFloating(
  anchorRef: RefObject<HTMLElement | null>,
  floatingRef: RefObject<HTMLElement | null>,
  open: boolean,
  placement: Placement = 'bottom-start',
) {
  const [pos, setPos] = useState<FloatingPos | null>(null)

  const update = useCallback(() => {
    const a = anchorRef.current
    const f = floatingRef.current
    if (!a || !f) return
    const r = a.getBoundingClientRect()
    const fw = f.offsetWidth
    const fh = f.offsetHeight
    const vw = window.innerWidth
    const vh = window.innerHeight
    let p = placement
    if (p.startsWith('bottom') && r.bottom + GAP + fh > vh - MARGIN && r.top - GAP - fh > MARGIN) p = p.replace('bottom', 'top') as Placement
    else if (p.startsWith('top') && r.top - GAP - fh < MARGIN && r.bottom + GAP + fh < vh - MARGIN) p = p.replace('top', 'bottom') as Placement
    if (p === 'right' && r.right + GAP + fw > vw - MARGIN) p = 'left'

    let top = 0
    let left = 0
    if (p === 'right' || p === 'left') {
      top = r.top + r.height / 2 - fh / 2
      left = p === 'right' ? r.right + GAP : r.left - GAP - fw
    } else {
      top = p.startsWith('bottom') ? r.bottom + GAP : r.top - GAP - fh
      if (p.endsWith('start')) left = r.left
      else if (p.endsWith('end')) left = r.right - fw
      else left = r.left + r.width / 2 - fw / 2
    }
    left = Math.max(MARGIN, Math.min(left, vw - fw - MARGIN))
    top = Math.max(MARGIN, Math.min(top, vh - fh - MARGIN))
    setPos({ top, left, placement: p })
  }, [anchorRef, floatingRef, placement])

  useLayoutEffect(() => {
    if (!open) {
      setPos(null)
      return
    }
    update()
    const raf = requestAnimationFrame(update)
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [open, update])

  return { pos, update }
}
