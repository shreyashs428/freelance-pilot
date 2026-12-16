import { useEffect, useRef } from 'react'

export type HotkeyMap = Record<string, (e: KeyboardEvent) => void>

export function isTypingTarget(target: EventTarget | null) {
  const el = target as HTMLElement | null
  if (!el) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
export const MOD_LABEL = isMac ? '⌘' : 'Ctrl'

/**
 * Keyboard shortcuts. Keys: `mod+k` (Cmd on Mac, Ctrl elsewhere), single keys (`n`, `?`, `shift+n`)
 * and two-key sequences (`g d`). Single keys and sequences are ignored while typing in a field
 * or while a modal dialog is open; `mod+` combos always fire.
 */
export function useHotkeys(map: HotkeyMap, enabled = true) {
  const mapRef = useRef(map)
  mapRef.current = map

  useEffect(() => {
    if (!enabled) return
    let pending: string | null = null
    let timer: ReturnType<typeof setTimeout> | undefined

    const onKeyDown = (e: KeyboardEvent) => {
      const m = mapRef.current
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
      const mod = isMac ? e.metaKey : e.ctrlKey
      if (mod && !e.altKey) {
        const combo = `mod+${key}`
        if (m[combo]) {
          e.preventDefault()
          m[combo](e)
        }
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (isTypingTarget(e.target)) return
      if (document.querySelector('[data-focus-trap][aria-modal="true"]')) return

      if (pending) {
        const seq = `${pending} ${key}`
        pending = null
        clearTimeout(timer)
        if (m[seq]) {
          e.preventDefault()
          m[seq](e)
          return
        }
      }
      const single = e.key === '?' ? '?' : e.shiftKey ? `shift+${key}` : key
      if (Object.keys(m).some((k) => k.startsWith(`${single} `))) {
        pending = single
        timer = setTimeout(() => (pending = null), 1000)
        return
      }
      if (m[single]) {
        e.preventDefault()
        m[single](e)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      clearTimeout(timer)
    }
  }, [enabled])
}
