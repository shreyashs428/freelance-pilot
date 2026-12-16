import { Eye, PenLine } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { Markdown } from '@/components/markdown'
import { TagInput } from '@/components/tag-input'
import { Button, Dialog, Field, Input, Select, Tabs, Textarea } from '@/components/ui'
import { useProjects } from '@/features/projects/hooks'
import { useProspects } from '@/features/prospects/hooks'
import { KIND_META } from '@/lib/constants'
import type { CreateDefaults } from '@/stores/ui'
import { KNOWLEDGE_KINDS, type KnowledgeDoc, type KnowledgeKind } from '@/types'
import { useCreateDoc, useUpdateDoc } from './hooks'

const MAX_CHARS = 200_000

function initial(doc?: KnowledgeDoc, d?: CreateDefaults) {
  return {
    title: doc?.title ?? '',
    kind: doc?.kind ?? ('note' as KnowledgeKind),
    content: doc?.content ?? '',
    tags: doc?.tags ?? [],
    prospectId: doc?.prospectId ?? d?.prospectId ?? '',
    projectId: doc?.projectId ?? d?.projectId ?? '',
  }
}

export function DocEditorDialog({ open, onClose, doc, defaults, onSaved }: { open: boolean; onClose: () => void; doc?: KnowledgeDoc; defaults?: CreateDefaults; onSaved?: (d: KnowledgeDoc) => void }) {
  const [form, setForm] = useState(() => initial(doc, defaults))
  const [tab, setTab] = useState<'write' | 'preview'>('write')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const create = useCreateDoc()
  const update = useUpdateDoc()
  const prospects = useProspects()
  const projects = useProjects()

  useEffect(() => {
    if (open) {
      setForm(initial(doc, defaults))
      setErrors({})
      setTab('write')
    }
  }, [open, doc, defaults])
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }))

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const errs: Record<string, string> = {}
    if (!form.title.trim()) errs.title = 'Title is required'
    if (!form.content.trim()) errs.content = 'Add some content'
    if (form.content.length > MAX_CHARS) errs.content = `Max ${MAX_CHARS.toLocaleString()} characters`
    setErrors(errs)
    // The content error is shown under the editor: leave the preview so it can be seen (and fixed).
    if (errs.content) setTab('write')
    if (Object.keys(errs).length) return
    const body = { ...form, title: form.title.trim(), prospectId: form.prospectId || null, projectId: form.projectId || null }
    const opts = {
      onSuccess: (d: KnowledgeDoc) => {
        onSaved?.(d)
        onClose()
      },
    }
    if (doc) update.mutate({ id: doc.id, patch: body }, opts)
    else create.mutate(body, opts)
  }

  const words = form.content.trim() ? form.content.trim().split(/\s+/).length : 0

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={doc ? 'Edit document' : 'New document'}
      description="Proposals, SOWs, rate cards, case studies, meeting notes — the copilot will cite them."
      size="xl"
      footer={
        <>
          <span className="mr-auto text-xs tabular text-fg-subtle">
            {words.toLocaleString()} words · {form.content.length.toLocaleString()} chars
          </span>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="doc-form" loading={create.isPending || update.isPending}>
            {doc ? 'Save changes' : 'Save document'}
          </Button>
        </>
      }
    >
      <form id="doc-form" onSubmit={submit} className="grid gap-4 p-5 md:grid-cols-4" noValidate>
        <Field label="Title" required error={errors.title} className="md:col-span-3">
          <Input value={form.title} onChange={(e) => set('title', e.target.value)} placeholder="Acme — Statement of Work v2" maxLength={200} data-autofocus />
        </Field>
        <Field label="Kind">
          <Select value={form.kind} onChange={(e) => set('kind', e.target.value as KnowledgeKind)} options={KNOWLEDGE_KINDS.map((k) => ({ value: k, label: KIND_META[k].label }))} />
        </Field>
        <Field label="Linked prospect" className="md:col-span-2">
          <Select value={form.prospectId} onChange={(e) => set('prospectId', e.target.value)} placeholder="None" options={(prospects.data ?? []).map((p) => ({ value: p.id, label: p.name }))} />
        </Field>
        <Field label="Linked project" className="md:col-span-2">
          <Select value={form.projectId} onChange={(e) => set('projectId', e.target.value)} placeholder="None" options={(projects.data ?? []).map((p) => ({ value: p.id, label: p.name }))} />
        </Field>
        <Field label="Tags" className="md:col-span-4">
          <TagInput value={form.tags} onChange={(t) => set('tags', t)} />
        </Field>
        <div className="md:col-span-4">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[13px] font-medium">
              Content <span className="text-rose-500">*</span> <span className="font-normal text-fg-subtle">(Markdown)</span>
            </span>
            <Tabs
              label="Editor mode"
              value={tab}
              onChange={setTab}
              items={[
                { value: 'write', label: 'Write', icon: <PenLine /> },
                { value: 'preview', label: 'Preview', icon: <Eye /> },
              ]}
            />
          </div>
          {tab === 'write' ? (
            <Field label="Content" srOnlyLabel error={errors.content}>
              <Textarea value={form.content} onChange={(e) => set('content', e.target.value)} rows={14} className="font-mono text-[13px]" placeholder={'# Scope\n\n- Discovery workshop\n- 3 design rounds\n\n**Rate:** $120/h'} />
            </Field>
          ) : (
            <div className="min-h-72 rounded-lg border border-border bg-surface-2/40 p-4">
              {form.content.trim() ? <Markdown>{form.content}</Markdown> : <p className="text-sm text-fg-subtle">Nothing to preview yet.</p>}
            </div>
          )}
        </div>
      </form>
    </Dialog>
  )
}
