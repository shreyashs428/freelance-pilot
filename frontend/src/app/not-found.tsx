import { ArrowLeft, Compass } from 'lucide-react'
import { motion } from 'motion/react'
import { Link } from 'react-router-dom'
import { buttonClasses } from '@/components/ui'
import { useDocumentTitle } from '@/hooks/use-document-title'

export function NotFoundPage() {
  useDocumentTitle('Page not found')
  return (
    <div className="flex min-h-[70vh] flex-col items-center justify-center px-6 text-center">
      <motion.div initial={{ scale: 0.8, opacity: 0, rotate: -20 }} animate={{ scale: 1, opacity: 1, rotate: 0 }} transition={{ type: 'spring', stiffness: 200, damping: 15 }}>
        <div className="relative mb-6 flex size-20 items-center justify-center rounded-3xl border border-border bg-surface shadow-glow">
          <Compass className="size-9 text-accent" />
        </div>
      </motion.div>
      <p className="text-gradient text-6xl font-bold tracking-tighter tabular">404</p>
      <h1 className="mt-2 text-lg font-semibold">This page drifted off course</h1>
      <p className="mt-1 max-w-sm text-sm text-fg-muted">The page you’re looking for doesn’t exist or was moved.</p>
      <Link to="/" className={buttonClasses('primary', 'md', 'mt-6')}>
        <ArrowLeft /> Back to dashboard
      </Link>
    </div>
  )
}
