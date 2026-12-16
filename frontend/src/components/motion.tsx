import { motion, type HTMLMotionProps, type Variants } from 'motion/react'
import { cn } from '@/lib/utils'

export const ease = [0.22, 1, 0.36, 1] as const

export const staggerContainer: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.045, delayChildren: 0.02 } },
}

export const fadeUp: Variants = {
  hidden: { opacity: 0, y: 8 },
  show: { opacity: 1, y: 0, transition: { duration: 0.3, ease } },
}

export function Stagger({ className, children, ...props }: HTMLMotionProps<'div'>) {
  return (
    <motion.div variants={staggerContainer} initial="hidden" animate="show" className={className} {...props}>
      {children}
    </motion.div>
  )
}

export function StaggerItem({ className, children, ...props }: HTMLMotionProps<'div'>) {
  return (
    <motion.div variants={fadeUp} className={cn(className)} {...props}>
      {children}
    </motion.div>
  )
}
