import { AlertTriangle, BookOpenText, Check, Copy, FileSignature, RefreshCw, Save, Sparkles } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Markdown } from '@/components/markdown'
import { Button, Dialog, Field, Textarea } from '@/components/ui'
import { useGenerateProposal } from '@/features/ai/hooks'
import { useCreateDoc } from '@/features/knowledge/hooks'
import { formatCurrency } from '@/lib/format'
import type { Prospect } from '@/types'
import { useAddActivity } from './hooks'

const PHASES = ['Reading the deal and its history…', 'Searching your past proposals and rate card…', 'Matching case studies…', 'Writing and pricing the proposal…']

function Working() {
  const [i, setI] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setI((n) => Math.min(n + 1, PHASES.length - 1)), 1400)
    return () => clearInterval(t)
  }, [])
  return (
    <div className="flex flex-col items-center gap-4 py-12" aria-busy="true" aria-live="polite">
      <motion.span
        className="flex size-12 items-center justify-center rounded-2xl bg-accent-gradient text-white shadow-glow"
        animate={{ rotate: [0, 8, -8, 0], scale: [1, 1.05, 1] }}
        transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}
      >
        <Sparkles className="size-6" />
      </motion.span>
      <AnimatePresence mode="wait">
        <motion.p key={i} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} className="text-[13px] text-fg-muted">
          {PHASES[i]}
        </motion.p>
      </AnimatePresence>
    </div>
  )
}

/** AI proposal grounded in the user's past proposals, rate card and this client's history (RAG). */
export function ProposalDialog({ open, onClose, prospect }: { open: boolean; onClose: () => void; prospect: Pick<Prospect, 'id' | 'name' | 'company' | 'value'> }) {
  const [brief, setBrief] = useState('')
  const [copied, setCopied] = useState(false)
  const gen = useGenerateProposal()
  const save = useCreateDoc()
  const log = useAddActivity(prospect.id)
  const data = gen.data

  const copy = async () => {
    if (!data) return
    try {
      await navigator.clipboard.writeText(data.markdown)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error('Couldn’t copy: select the text and copy it manually')
    }
  }

  return (
    <Dialog open={open} onClose={onClose} title="Write a proposal" description={`For ${prospect.company ?? prospect.name}, grounded in your past proposals, rate card and notes.`} size="xl">
      <div className="space-y-4 p-5">
        {!data && !gen.isPending && (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault()
              gen.mutate({ prospectId: prospect.id, brief: brief.trim() || undefined })
            }}
          >
            <Field label="Brief" hint="Optional: scope, budget, timeline or anything the client asked for. Leave empty to use their notes and history.">
              <Textarea rows={4} value={brief} onChange={(e) => setBrief(e.target.value)} maxLength={4000} placeholder="e.g. Marketing site redesign, 6 weeks, they mentioned a $15k budget" data-autofocus />
            </Field>
            <div className="flex justify-end">
              <Button type="submit" variant="primary" leftIcon={<FileSignature />}>
                Generate proposal
              </Button>
            </div>
          </form>
        )}

        {gen.isPending && <Working />}

        {data && !gen.isPending && (
          <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
            {data.warnings.length > 0 && (
              <ul className="space-y-1 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-[13px] text-amber-800 dark:text-amber-200" aria-label="Check before sending">
                {data.warnings.map((w) => (
                  <li key={w} className="flex gap-2">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" /> {w}
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-[13px]">
              <span>
                <span className="text-fg-subtle">Total </span>
                <span className="font-semibold tabular">{formatCurrency(data.pricing.total, data.pricing.currency)}</span>
              </span>
              {data.timelineWeeks && (
                <span>
                  <span className="text-fg-subtle">Timeline </span>
                  <span className="font-semibold">{data.timelineWeeks} weeks</span>
                </span>
              )}
              <span>
                <span className="text-fg-subtle">Deal value </span>
                <span className="font-semibold tabular">{formatCurrency(prospect.value, data.pricing.currency)}</span>
              </span>
            </div>
            <div className="max-h-[50vh] overflow-y-auto rounded-xl border border-border bg-surface-2/30 px-5 py-4" data-testid="proposal-preview">
              <Markdown>{data.markdown}</Markdown>
            </div>
            {data.sources.length > 0 && (
              <div>
                <h4 className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-fg-subtle">
                  <BookOpenText className="size-3.5" /> Sources
                </h4>
                <ol className="flex flex-wrap gap-1.5">
                  {data.sources.map((s) => (
                    <li key={s.ref} className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-2 py-0.5 text-[11px] text-fg-muted">
                      <span className="font-semibold text-accent">[{s.ref}]</span> {s.title}
                    </li>
                  ))}
                </ol>
              </div>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button size="sm" variant="ghost" leftIcon={<RefreshCw />} onClick={() => {
                  gen.reset()
                  save.reset()
                }}>
                Start over
              </Button>
              <Button
                size="sm"
                variant="ghost"
                loading={log.isPending}
                onClick={() => log.mutate({ type: 'proposal', content: `Proposal sent: ${data.title} (${formatCurrency(data.pricing.total, data.pricing.currency)})` })}
              >
                Log as sent
              </Button>
              <Button
                size="sm"
                variant="secondary"
                leftIcon={<Save />}
                loading={save.isPending}
                disabled={save.isSuccess}
                onClick={() => save.mutate({ title: data.title, kind: 'proposal', content: data.markdown, prospectId: prospect.id, tags: ['proposal', 'ai-draft'] })}
              >
                {save.isSuccess ? 'Saved' : 'Save to Knowledge'}
              </Button>
              <Button size="sm" variant="primary" leftIcon={copied ? <Check /> : <Copy />} onClick={copy}>
                {copied ? 'Copied' : 'Copy Markdown'}
              </Button>
            </div>
            {save.data && (
              <p className="text-right text-xs text-fg-subtle">
                Saved as <Link className="text-accent hover:underline" to={`/knowledge/${save.data.id}`}>{save.data.title}</Link>
              </p>
            )}
          </motion.div>
        )}
      </div>
    </Dialog>
  )
}
