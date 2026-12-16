import { motion } from 'motion/react'
import { Bot, CalendarCheck, KanbanSquare, LineChart, Sparkles } from 'lucide-react'
import type { ReactNode } from 'react'
import { Logo } from '@/components/logo'
import { useDocumentTitle } from '@/hooks/use-document-title'

const FEATURES = [
  { icon: KanbanSquare, title: 'Tasks & projects', text: 'Kanban, lists, subtasks and a quick-add that understands “!high @friday #billing”.' },
  { icon: LineChart, title: 'Pipeline that closes', text: 'Track every lead from first touch to won, with weighted value and win rate.' },
  { icon: CalendarCheck, title: 'Never miss a follow-up', text: 'Overdue, today and upcoming — reschedule in one click.' },
  { icon: Bot, title: 'Agentic AI copilot', text: 'Plans your day, drafts emails and answers from your own notes with citations.' },
]

export function AuthLayout({ title, subtitle, children }: { title: string; subtitle: ReactNode; children: ReactNode }) {
  useDocumentTitle(title)
  return (
    <div className="flex min-h-dvh bg-bg text-fg">
      <aside className="relative hidden w-[46%] max-w-[720px] overflow-hidden lg:flex lg:flex-col" aria-label="About FreelancePilot">
        <div
          className="absolute inset-0 animate-gradient bg-[length:300%_300%]"
          style={{ backgroundImage: 'linear-gradient(120deg, #1e1b4b, #312e81, #4c1d95, #581c87, #1e1b4b)' }}
          aria-hidden="true"
        />
        <div className="absolute -left-24 top-1/4 size-96 animate-float rounded-full bg-indigo-500/30 blur-3xl" aria-hidden="true" />
        <div className="absolute -right-16 bottom-10 size-80 animate-float rounded-full bg-fuchsia-500/25 blur-3xl [animation-delay:-4s]" aria-hidden="true" />
        <div
          className="absolute inset-0 opacity-[0.07]"
          style={{ backgroundImage: 'radial-gradient(circle at 1px 1px, white 1px, transparent 0)', backgroundSize: '24px 24px' }}
          aria-hidden="true"
        />
        <div className="relative flex flex-1 flex-col justify-between p-10 text-white xl:p-14">
          <Logo className="[&_span]:text-white" />
          <div>
            <motion.p initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-xs font-medium backdrop-blur">
              <Sparkles className="size-3.5" /> Your freelance business, on autopilot
            </motion.p>
            <motion.h2 initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0, transition: { delay: 0.05 } }} className="max-w-md text-4xl font-semibold leading-tight tracking-tight">
              Run your work and your pipeline in one calm place.
            </motion.h2>
            <ul className="mt-8 space-y-5">
              {FEATURES.map((f, i) => (
                <motion.li key={f.title} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0, transition: { delay: 0.12 + i * 0.07 } }} className="flex gap-3.5">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-white/15 bg-white/10 backdrop-blur">
                    <f.icon className="size-4" />
                  </span>
                  <span>
                    <span className="block text-sm font-semibold">{f.title}</span>
                    <span className="block text-sm text-white/75">{f.text}</span>
                  </span>
                </motion.li>
              ))}
            </ul>
          </div>
          <p className="text-xs text-white/60">Built for independent designers, developers and consultants.</p>
        </div>
      </aside>
      <main className="relative flex flex-1 items-center justify-center px-5 py-10 sm:px-8">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-64 bg-gradient-to-b from-accent-soft to-transparent lg:hidden" aria-hidden="true" />
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }} className="relative w-full max-w-sm">
          <Logo className="mb-8 lg:hidden" />
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-1.5 text-sm text-fg-muted">{subtitle}</p>
          <div className="mt-7">{children}</div>
        </motion.div>
      </main>
    </div>
  )
}
