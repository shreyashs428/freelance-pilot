import { AlertTriangle, Check, Copy, Lightbulb, Mail, RefreshCw, Sparkles } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button, Card, Field, Input, Select, SkeletonText, Tabs, Textarea } from '@/components/ui'
import { useDraftEmail, useProspectInsights } from '@/features/ai/hooks'
import { EMAIL_PURPOSE_LABELS } from '@/lib/constants'
import { EMAIL_PURPOSES, type EmailPurpose, type ID } from '@/types'
import { ScoreRing } from './prospect-badges'

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success('Copied to clipboard')
  } catch {
    toast.error('Couldn’t copy — select the text and copy manually')
  }
}

function Insights({ prospectId }: { prospectId: ID }) {
  const insights = useProspectInsights()
  const data = insights.data
  if (!data && !insights.isPending)
    return (
      <div className="flex flex-col items-center gap-3 py-6 text-center">
        <p className="max-w-xs text-[13px] text-fg-muted">Summarise this relationship, surface risks and get concrete next steps — grounded in your notes and history.</p>
        <Button variant="primary" leftIcon={<Sparkles />} onClick={() => insights.mutate(prospectId)}>
          Get insights
        </Button>
      </div>
    )
  if (insights.isPending)
    return (
      <div className="space-y-4 py-2" aria-busy="true" aria-label="Generating insights">
        <SkeletonText lines={3} />
        <SkeletonText lines={2} />
      </div>
    )
  if (!data) return null
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
      <div className="flex items-start gap-3">
        <ScoreRing score={data.score} size={48} />
        <p className="flex-1 text-[13px] leading-relaxed text-fg-muted">{data.summary}</p>
      </div>
      {data.nextSteps.length > 0 && (
        <div>
          <h4 className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-fg-subtle">
            <Lightbulb className="size-3.5" /> Next steps
          </h4>
          <ol className="space-y-1.5">
            {data.nextSteps.map((s, i) => (
              <motion.li key={i} initial={{ opacity: 0, x: -4 }} animate={{ opacity: 1, x: 0, transition: { delay: i * 0.06 } }} className="flex gap-2 text-[13px]">
                <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[11px] font-semibold text-accent">{i + 1}</span>
                <span>{s}</span>
              </motion.li>
            ))}
          </ol>
        </div>
      )}
      {data.risks.length > 0 && (
        <div>
          <h4 className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-fg-subtle">
            <AlertTriangle className="size-3.5" /> Risks
          </h4>
          <ul className="space-y-1">
            {data.risks.map((r, i) => (
              <li key={i} className="flex gap-2 rounded-lg bg-amber-500/8 px-2.5 py-1.5 text-[13px] text-amber-800 dark:text-amber-200">
                {r}
              </li>
            ))}
          </ul>
        </div>
      )}
      <Button size="sm" variant="ghost" leftIcon={<RefreshCw />} onClick={() => insights.mutate(prospectId)}>
        Refresh
      </Button>
    </motion.div>
  )
}

function DraftEmail({ prospectId }: { prospectId: ID }) {
  const [purpose, setPurpose] = useState<EmailPurpose>('follow_up')
  const [notes, setNotes] = useState('')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [copied, setCopied] = useState(false)
  const draft = useDraftEmail()
  const generate = () =>
    draft.mutate(
      { prospectId, purpose, notes: notes.trim() || undefined },
      {
        onSuccess: (d) => {
          setSubject(d.subject)
          setBody(d.body)
        },
      },
    )
  const hasDraft = !!(subject || body)
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-[160px_1fr]">
        <Field label="Purpose">
          <Select value={purpose} onChange={(e) => setPurpose(e.target.value as EmailPurpose)} options={EMAIL_PURPOSES.map((p) => ({ value: p, label: EMAIL_PURPOSE_LABELS[p] }))} />
        </Field>
        <Field label="Extra context (optional)">
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. mention the March start date" />
        </Field>
      </div>
      <Button variant={hasDraft ? 'secondary' : 'primary'} leftIcon={<Sparkles />} onClick={generate} loading={draft.isPending}>
        {hasDraft ? 'Regenerate' : 'Draft email'}
      </Button>
      <AnimatePresence>
        {draft.isPending && !hasDraft && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <SkeletonText lines={5} />
          </motion.div>
        )}
        {hasDraft && (
          <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="space-y-2">
            <Field label="Subject">
              <Input value={subject} onChange={(e) => setSubject(e.target.value)} />
            </Field>
            <Field label="Body" hint="Edit freely — nothing is sent. Copy it into your email client.">
              <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={10} autoGrow maxHeight={420} />
            </Field>
            <Button
              size="sm"
              variant="secondary"
              leftIcon={copied ? <Check /> : <Copy />}
              onClick={async () => {
                await copy(`Subject: ${subject}\n\n${body}`)
                setCopied(true)
                setTimeout(() => setCopied(false), 1500)
              }}
            >
              {copied ? 'Copied' : 'Copy email'}
            </Button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

export function AiProspectPanel({ prospectId }: { prospectId: ID }) {
  const [tab, setTab] = useState<'insights' | 'email'>('insights')
  return (
    <Card className="relative overflow-hidden">
      <div className="pointer-events-none absolute -right-16 -top-16 size-40 rounded-full bg-violet-500/15 blur-3xl" aria-hidden="true" />
      <div className="relative flex items-center justify-between gap-2 px-4 pt-4 sm:px-5">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <span className="flex size-6 items-center justify-center rounded-md bg-accent-gradient text-white">
            <Sparkles className="size-3.5" />
          </span>
          AI assistant
        </h2>
        <Tabs
          label="AI tools"
          value={tab}
          onChange={setTab}
          items={[
            { value: 'insights', label: 'Insights', icon: <Lightbulb /> },
            { value: 'email', label: 'Draft email', icon: <Mail /> },
          ]}
        />
      </div>
      <div className="relative p-4 sm:p-5">{tab === 'insights' ? <Insights prospectId={prospectId} /> : <DraftEmail prospectId={prospectId} />}</div>
    </Card>
  )
}
