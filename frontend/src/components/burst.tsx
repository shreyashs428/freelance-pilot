import { motion } from 'motion/react'
import { useEffect, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { usePrefersReducedMotion } from '@/hooks/use-media-query'
import { useUiStore } from '@/stores/ui'

const COLORS = ['#6366f1', '#8b5cf6', '#a855f7', '#10b981', '#f59e0b', '#ec4899', '#0ea5e9']

function Particles({ id, x, y }: { id: number; x: number; y: number }) {
  const clear = useUiStore((s) => s.clearBurst)
  const particles = useMemo(
    () =>
      Array.from({ length: 36 }, (_, i) => {
        const angle = (i / 36) * Math.PI * 2 + Math.random() * 0.3
        const dist = 70 + Math.random() * 110
        return {
          dx: Math.cos(angle) * dist,
          dy: Math.sin(angle) * dist - 40,
          rot: Math.random() * 540 - 270,
          size: 5 + Math.random() * 6,
          color: COLORS[i % COLORS.length],
          round: i % 3 === 0,
          delay: Math.random() * 0.08,
        }
      }),
    [],
  )
  useEffect(() => {
    const t = setTimeout(() => clear(id), 1400)
    return () => clearTimeout(t)
  }, [clear, id])
  return (
    <div className="pointer-events-none fixed z-[120]" style={{ left: x, top: y }} aria-hidden="true">
      <motion.div
        className="absolute -left-10 -top-10 size-20 rounded-full bg-emerald-400/30 blur-xl"
        initial={{ scale: 0.2, opacity: 0.9 }}
        animate={{ scale: 2.4, opacity: 0 }}
        transition={{ duration: 0.8, ease: 'easeOut' }}
      />
      {particles.map((p, i) => (
        <motion.span
          key={i}
          className="absolute block"
          style={{ width: p.size, height: p.round ? p.size : p.size * 0.45, background: p.color, borderRadius: p.round ? 999 : 2 }}
          initial={{ x: 0, y: 0, opacity: 1, rotate: 0, scale: 1 }}
          animate={{ x: p.dx, y: [0, p.dy, p.dy + 90], opacity: [1, 1, 0], rotate: p.rot, scale: [1, 1, 0.6] }}
          transition={{ duration: 1.15, delay: p.delay, ease: [0.2, 0.7, 0.4, 1], times: [0, 0.55, 1] }}
        />
      ))}
    </div>
  )
}

/** Confetti-like burst (pure motion, no package). Trigger with useUiStore.getState().celebrate(x, y). */
export function BurstLayer() {
  const bursts = useUiStore((s) => s.bursts)
  const clear = useUiStore((s) => s.clearBurst)
  const reduced = usePrefersReducedMotion()
  useEffect(() => {
    if (reduced) bursts.forEach((b) => clear(b.id))
  }, [reduced, bursts, clear])
  if (reduced || typeof document === 'undefined') return null
  return createPortal(
    <>
      {bursts.map((b) => (
        <Particles key={b.id} {...b} />
      ))}
    </>,
    document.body,
  )
}
