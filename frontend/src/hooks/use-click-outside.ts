import { useEffect, type RefObject } from 'react'

export function useClickOutside(refs: RefObject<HTMLElement | null>[], handler: () => void, enabled = true) {
  useEffect(() => {
    if (!enabled) return
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (refs.some((r) => r.current?.contains(target))) return
      handler()
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [refs, handler, enabled])
}
