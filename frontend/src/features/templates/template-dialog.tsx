import { AlertTriangle, Check, Copy, FileText, Mail, MessageSquarePlus, Plus } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Badge, Button, Dialog, EmptyState, Skeleton } from '@/components/ui'
import { LoadError } from '@/components/load-error'
import { useAddActivity } from '@/features/prospects/hooks'
import { cn } from '@/lib/utils'
import { useUiStore } from '@/stores/ui'
import type { Prospect } from '@/types'
import { useRenderedTemplate, useTemplates } from './hooks'

/** Pick a saved template and see it filled in with this prospect's data (nothing is sent). */
export function TemplateDialog({ open, onClose, prospect }: { open: boolean; onClose: () => void; prospect: Pick<Prospect, 'id' | 'name' | 'email'> }) {
  const templates = useTemplates(open)
  const list = templates.data?.templates ?? []
  const [picked, setPicked] = useState<string | null>(null)
  // A remembered pick that is no longer in the list (deleted since) falls back to the first template.
  const selected = (picked && list.some((t) => t.id === picked) ? picked : list[0]?.id) ?? null
  const setSelected = setPicked
  const [copied, setCopied] = useState(false)
  const rendered = useRenderedTemplate(open ? selected : null, prospect.id)
  const addActivity = useAddActivity(prospect.id)
  const openCreate = useUiStore((s) => s.openCreate)

  const r = rendered.data
  const text = r ? (r.subject ? `Subject: ${r.subject}\n\n${r.body}` : r.body) : ''

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
      toast.success('Copied to clipboard')
    } catch {
      toast.error('Couldn’t copy: select the text and copy it manually')
    }
  }

  return (
    <Dialog open={open} onClose={onClose} title="Use a template" description={`Filled in for ${prospect.name}. Placeholders in [brackets] have no value yet.`} size="xl">
      {templates.isError && !templates.data ? (
        <div className="p-5">
          <LoadError bare what="your templates" error={templates.error} onRetry={() => templates.refetch()} />
        </div>
      ) : templates.isLoading ? (
        <div className="grid gap-4 p-5 sm:grid-cols-[14rem_1fr]">
          <Skeleton className="h-48 rounded-xl" />
          <Skeleton className="h-48 rounded-xl" />
        </div>
      ) : list.length === 0 ? (
        <div className="p-5">
          <EmptyState
            icon={<FileText />}
            title="No templates yet"
            description="Save reusable emails as Knowledge documents of kind “Template”. Use variables like {{prospect.firstName}} and {{me.name}}."
            action={
              <Button
                variant="secondary"
                leftIcon={<Plus />}
                onClick={() => {
                  onClose()
                  openCreate('doc')
                }}
              >
                New document
              </Button>
            }
          />
        </div>
      ) : (
        <div className="grid min-h-0 gap-4 p-5 sm:grid-cols-[14rem_1fr]">
          <ul className="space-y-1 overflow-y-auto sm:max-h-[26rem]" aria-label="Templates">
            {list.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  onClick={() => setSelected(t.id)}
                  aria-current={selected === t.id}
                  className={cn('w-full rounded-lg px-2.5 py-2 text-left transition-colors', selected === t.id ? 'bg-accent-soft' : 'hover:bg-surface-2')}
                >
                  <span className="block truncate text-[13px] font-medium">{t.title}</span>
                  <span className="block truncate text-[11px] text-fg-subtle">{t.variables.length ? `${t.variables.length} variable${t.variables.length > 1 ? 's' : ''}` : 'No variables'}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="min-w-0 space-y-3">
            <AnimatePresence mode="wait" initial={false}>
              {rendered.isError && !r ? (
                <motion.div key="error" exit={{ opacity: 0 }}>
                  <LoadError bare what="this template" error={rendered.error} onRetry={() => rendered.refetch()} />
                </motion.div>
              ) : rendered.isLoading || !r ? (
                <motion.div key="loading" exit={{ opacity: 0 }}>
                  <Skeleton className="h-64 w-full rounded-xl" />
                </motion.div>
              ) : (
                <motion.div key={selected} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="space-y-3">
                  {r.missing.length > 0 && (
                    <p className="flex flex-wrap items-center gap-1.5 text-[12px] text-amber-700 dark:text-amber-300">
                      <AlertTriangle className="size-3.5" /> Missing:
                      {r.missing.map((m) => (
                        <Badge key={m} tone="warning">
                          {m}
                        </Badge>
                      ))}
                    </p>
                  )}
                  <div className="rounded-xl border border-border bg-surface-2/30" data-testid="template-preview">
                    {r.subject && (
                      <p className="border-b border-border px-4 py-2.5 text-[13px]">
                        <span className="text-fg-subtle">Subject: </span>
                        <span className="font-medium">{r.subject}</span>
                      </p>
                    )}
                    <pre className="max-h-80 overflow-y-auto whitespace-pre-wrap px-4 py-3 font-sans text-[13px] leading-relaxed">{r.body}</pre>
                  </div>
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      leftIcon={<MessageSquarePlus />}
                      loading={addActivity.isPending}
                      onClick={() => addActivity.mutate({ type: 'email', content: `Sent “${r.title ?? 'template'}”${r.subject ? `: ${r.subject}` : ''}` })}
                    >
                      Log as sent
                    </Button>
                    {prospect.email && (
                      <a
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-3 text-[13px] hover:bg-surface-2"
                        href={`mailto:${encodeURIComponent(prospect.email)}?subject=${encodeURIComponent(r.subject ?? '')}&body=${encodeURIComponent(r.body)}`}
                      >
                        <Mail className="size-4" /> Open in mail app
                      </a>
                    )}
                    <Button size="sm" variant="primary" leftIcon={copied ? <Check /> : <Copy />} onClick={copy}>
                      {copied ? 'Copied' : 'Copy'}
                    </Button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      )}
    </Dialog>
  )
}
