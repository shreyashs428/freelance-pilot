import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { isComposingKey } from '@/lib/utils'

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]'

let lockCount = 0

/** Trap focus inside `ref` while active, close on Escape, restore focus and lock body scroll. */
export function useFocusTrap(ref: RefObject<HTMLElement | null>, active: boolean, onEscape?: () => void) {
  // The latest handler, so Escape never runs a stale closure from the render that opened the trap.
  const escapeRef = useRef(onEscape)
  useLayoutEffect(() => {
    escapeRef.current = onEscape
  })
  useEffect(() => {
    if (!active) return
    const node = ref.current
    const previouslyFocused = document.activeElement as HTMLElement | null

    lockCount++
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const focusFirst = () => {
      if (!node) return
      if (node.contains(document.activeElement)) return
      const auto = node.querySelector<HTMLElement>('[data-autofocus], [autofocus]')
      const first = auto ?? node.querySelector<HTMLElement>(FOCUSABLE)
      ;(first ?? node).focus({ preventScroll: true })
    }
    const raf = requestAnimationFrame(focusFirst)

    const onKeyDown = (e: KeyboardEvent) => {
      if (!node) return
      if (e.key === 'Escape') {
        // Escape while an input method is composing cancels the composition, not the dialog.
        if (isComposingKey(e)) return
        // Only the top-most trap handles Escape.
        const traps = document.querySelectorAll('[data-focus-trap]')
        if (traps[traps.length - 1] !== node) return
        e.stopPropagation()
        escapeRef.current?.()
        return
      }
      if (e.key !== 'Tab') return
      const items = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.offsetParent !== null || el === document.activeElement,
      )
      if (items.length === 0) {
        e.preventDefault()
        node.focus()
        return
      }
      const first = items[0]
      const last = items[items.length - 1]
      if (e.shiftKey && (document.activeElement === first || !node.contains(document.activeElement))) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown, true)

    return () => {
      cancelAnimationFrame(raf)
      document.removeEventListener('keydown', onKeyDown, true)
      lockCount--
      if (lockCount <= 0) {
        lockCount = 0
        document.body.style.overflow = prevOverflow === 'hidden' ? '' : prevOverflow
      }
      if (previouslyFocused && document.contains(previouslyFocused)) previouslyFocused.focus({ preventScroll: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])
}
