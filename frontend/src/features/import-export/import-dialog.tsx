import { AlertTriangle, ArrowLeft, ArrowRight, Check, CheckCircle2, ClipboardPaste, Copy, FileSpreadsheet, UploadCloud, XCircle } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useMemo, useRef, useState } from 'react'
import { Badge, Button, Dialog, Field, Select, Spinner, Tabs, Textarea, type BadgeTone } from '@/components/ui'
import { ease } from '@/components/motion'
import { errorMessage } from '@/lib/api'
import { cn } from '@/lib/utils'
import type { ImportDuplicateMode, ImportEntity, ImportPreview, ImportResult, ImportRowStatus } from '@/types'
import { readTextFile } from './decode'
import { countOf, ENTITY_LABEL, useImportCommit, useImportPreview } from './hooks'

/** Mirrors the backend limit (characters of CSV text; the import routes accept bodies up to 4 MB). */
export const MAX_CSV_CHARS = 950_000

type Step = 'upload' | 'map' | 'review' | 'done'
const STEPS: { id: Step; label: string }[] = [
  { id: 'upload', label: 'Upload' },
  { id: 'map', label: 'Match columns' },
  { id: 'review', label: 'Review' },
]

const STATUS: Record<ImportRowStatus, { label: string; tone: BadgeTone }> = {
  new: { label: 'New', tone: 'success' },
  duplicate: { label: 'Duplicate', tone: 'warning' },
  invalid: { label: 'Invalid', tone: 'danger' },
}

const DUP_MODES: { value: ImportDuplicateMode; label: string; hint: string }[] = [
  { value: 'skip', label: 'Skip', hint: 'Keep existing records as they are' },
  { value: 'update', label: 'Update', hint: 'Fill in existing records with the file’s values' },
  { value: 'create', label: 'Create anyway', hint: 'Add them as new records' },
]

const SAMPLE: Record<ImportEntity, string> = {
  prospects: 'Name,Company,Email,Deal value,Stage,Expected close date,Tags\nJane Cooper,Acme Inc,jane@acme.com,"$4,500",Proposal,2027-01-31,web; redesign\n',
  tasks: 'Title,Priority,Due date,Project,Estimate\nWrite case study,High,2027-01-10,Portfolio refresh,90\n',
}

function StepDots({ step }: { step: Step }) {
  const idx = step === 'done' ? STEPS.length : STEPS.findIndex((s) => s.id === step)
  return (
    <ol className="flex items-center gap-2" aria-label="Import progress">
      {STEPS.map((s, i) => {
        const state = i < idx ? 'done' : i === idx ? 'current' : 'todo'
        return (
          <li key={s.id} className="flex items-center gap-2" aria-current={state === 'current' ? 'step' : undefined}>
            <span
              className={cn(
                'flex size-6 items-center justify-center rounded-full text-[11px] font-semibold transition-colors duration-300',
                state === 'done' && 'bg-emerald-500 text-white',
                state === 'current' && 'bg-accent-gradient text-white shadow-glow',
                state === 'todo' && 'bg-surface-2 text-fg-subtle',
              )}
            >
              {state === 'done' ? <Check className="size-3.5" /> : i + 1}
            </span>
            <span className={cn('hidden text-xs sm:inline', state === 'current' ? 'font-medium text-fg' : 'text-fg-subtle')}>{s.label}</span>
            {i < STEPS.length - 1 && (
              <span className="relative h-px w-6 bg-border sm:w-10" aria-hidden="true">
                <motion.span className="absolute inset-y-0 left-0 bg-emerald-500" initial={false} animate={{ width: i < idx ? '100%' : '0%' }} transition={{ duration: 0.4, ease }} />
              </span>
            )}
          </li>
        )
      })}
    </ol>
  )
}

function rowLabel(entity: ImportEntity, data: Record<string, unknown>) {
  const main = String((entity === 'prospects' ? data.name : data.title) ?? '').trim()
  const sub = entity === 'prospects' ? [data.company, data.email].filter(Boolean).join(' · ') : [data.priority, data.dueDate].filter(Boolean).join(' · ')
  return { main: main || '(empty)', sub: String(sub) }
}

export function ImportDialog({ entity, open, onClose }: { entity: ImportEntity; open: boolean; onClose: () => void }) {
  const [step, setStep] = useState<Step>('upload')
  const [csv, setCsv] = useState('')
  const [fileName, setFileName] = useState<string | null>(null)
  const [mode, setMode] = useState<'file' | 'paste'>('file')
  const [pasted, setPasted] = useState('')
  const [over, setOver] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [mapping, setMapping] = useState<Record<string, string>>({})
  const [duplicates, setDuplicates] = useState<ImportDuplicateMode>('skip')
  const [result, setResult] = useState<ImportResult | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const previewing = useImportPreview(entity)
  const commit = useImportCommit(entity)
  const label = ENTITY_LABEL[entity]

  const reset = () => {
    setStep('upload')
    setCsv('')
    setFileName(null)
    setPasted('')
    setError(null)
    setPreview(null)
    setMapping({})
    setDuplicates('skip')
    setResult(null)
  }
  const close = () => {
    onClose()
    setTimeout(reset, 250)
  }

  const analyse = (text: string, name: string | null) => {
    setError(null)
    if (!text.trim()) return setError('The file is empty.')
    if (text.length > MAX_CSV_CHARS) return setError('That file is too large (about 950 KB max). Split it into smaller files.')
    previewing.mutate(
      { csv: text },
      {
        onSuccess: (p) => {
          setCsv(text)
          setFileName(name)
          setPreview(p)
          setMapping(p.mapping)
          setStep('map')
        },
        onError: (e) => setError(errorMessage(e, 'Couldn’t read that file')),
      },
    )
  }

  const readFile = async (file: File | undefined) => {
    if (!file) return
    if (!/\.(csv|tsv|txt)$/i.test(file.name)) return setError('Choose a .csv, .tsv or .txt file.')
    let text: string
    try {
      text = await readTextFile(file)
    } catch {
      return setError('Couldn’t read that file.')
    }
    analyse(text, file.name)
  }

  const missingRequired = useMemo(() => (preview?.fields ?? []).filter((f) => f.required && !mapping[f.key]), [preview, mapping])
  const usedHeaders = new Set(Object.values(mapping).filter(Boolean))

  const toReview = () => {
    previewing.mutate(
      { csv, mapping },
      {
        onSuccess: (p) => {
          setPreview(p)
          setStep('review')
        },
        onError: (e) => setError(errorMessage(e)),
      },
    )
  }

  const runImport = () => {
    commit.mutate(
      { csv, mapping, duplicates },
      {
        onSuccess: (r) => {
          setResult(r)
          setStep('done')
        },
      },
    )
  }

  const importable = preview ? preview.counts.new + (duplicates === 'skip' ? 0 : preview.counts.duplicate) : 0

  const footer =
    step === 'map' ? (
      <>
        <Button variant="ghost" leftIcon={<ArrowLeft />} onClick={() => setStep('upload')}>
          Back
        </Button>
        <Button variant="primary" rightIcon={<ArrowRight />} onClick={toReview} disabled={missingRequired.length > 0} loading={previewing.isPending}>
          Review rows
        </Button>
      </>
    ) : step === 'review' ? (
      <>
        <Button variant="ghost" leftIcon={<ArrowLeft />} onClick={() => setStep('map')}>
          Back
        </Button>
        <Button variant="primary" onClick={runImport} disabled={importable === 0} loading={commit.isPending}>
          Import {countOf(importable, entity)}
        </Button>
      </>
    ) : step === 'done' ? (
      <Button variant="primary" onClick={close}>
        Done
      </Button>
    ) : (
      <Button variant="ghost" onClick={close}>
        Cancel
      </Button>
    )

  return (
    <Dialog open={open} onClose={close} title={`Import ${label.many}`} description="Bring your data in from a spreadsheet or another CRM (CSV)." size="xl" footer={footer}>
      <div className="flex flex-col gap-5 p-5">
        <StepDots step={step} />
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={step} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={{ duration: 0.22, ease }}>
            {step === 'upload' && (
              <div className="space-y-4">
                <Tabs
                  label="Import source"
                  value={mode}
                  onChange={setMode}
                  items={[
                    { value: 'file', label: 'Upload file', icon: <UploadCloud /> },
                    { value: 'paste', label: 'Paste', icon: <ClipboardPaste /> },
                  ]}
                />
                {mode === 'file' ? (
                  <div
                    onDragOver={(e) => {
                      e.preventDefault()
                      setOver(true)
                    }}
                    onDragLeave={() => setOver(false)}
                    onDrop={(e) => {
                      e.preventDefault()
                      setOver(false)
                      void readFile(e.dataTransfer.files[0])
                    }}
                    className={cn(
                      'flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-border bg-surface-2/40 p-10 text-center transition-colors',
                      over && 'border-accent bg-accent-soft',
                    )}
                  >
                    {previewing.isPending ? (
                      <span className="flex items-center gap-2 text-sm text-fg-muted">
                        <Spinner className="text-accent" /> Reading your file…
                      </span>
                    ) : (
                      <>
                        <motion.span animate={{ y: over ? -4 : 0 }} className={cn('flex size-12 items-center justify-center rounded-2xl bg-surface text-fg-subtle shadow-soft', over && 'text-accent')}>
                          <FileSpreadsheet className="size-6" />
                        </motion.span>
                        <p className="text-sm">
                          <button type="button" onClick={() => input.current?.click()} className="font-medium text-accent hover:underline">
                            Choose a CSV file
                          </button>{' '}
                          or drag it here
                        </p>
                        <p className="text-xs text-fg-subtle">Comma, semicolon or tab separated · first row is the header · up to 2,000 rows</p>
                      </>
                    )}
                    <input
                      ref={input}
                      type="file"
                      accept=".csv,.tsv,.txt,text/csv"
                      className="sr-only"
                      aria-label="CSV file"
                      onChange={(e) => {
                        void readFile(e.target.files?.[0])
                        e.target.value = ''
                      }}
                    />
                  </div>
                ) : (
                  <div className="space-y-2">
                    <Field label="CSV text" srOnlyLabel>
                      <Textarea rows={8} value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder={SAMPLE[entity]} className="font-mono text-xs" />
                    </Field>
                    <div className="flex justify-end">
                      <Button variant="primary" size="sm" onClick={() => analyse(pasted, null)} loading={previewing.isPending} disabled={!pasted.trim()}>
                        Continue
                      </Button>
                    </div>
                  </div>
                )}
                {error && (
                  <p role="alert" className="flex items-center gap-2 rounded-lg bg-rose-500/10 px-3 py-2 text-[13px] text-rose-700 dark:text-rose-300">
                    <XCircle className="size-4 shrink-0" /> {error}
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setMode('paste')
                    setPasted(SAMPLE[entity])
                  }}
                  className="inline-flex items-center gap-1.5 text-xs text-fg-subtle hover:text-fg"
                >
                  <Copy className="size-3.5" /> Try it with sample data
                </button>
              </div>
            )}

            {step === 'map' && preview && (
              <div className="space-y-4">
                <p className="text-[13px] text-fg-muted">
                  {fileName ? <span className="font-medium text-fg">{fileName}</span> : 'Pasted data'} · {preview.totalRows} rows · {preview.headers.length} columns. We matched the columns we recognised; adjust anything that’s off.
                </p>
                <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
                  {preview.fields.map((f, i) => {
                    const sample = preview.rows.find((r) => r.data[f.key] !== undefined && r.data[f.key] !== null && r.data[f.key] !== '')?.data[f.key]
                    return (
                      <motion.div key={f.key} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0, transition: { delay: Math.min(i, 12) * 0.025 } }}>
                        <Field label={f.label} required={f.required} hint={mapping[f.key] && sample !== undefined ? `e.g. ${Array.isArray(sample) ? sample.join(', ') : String(sample)}` : undefined}>
                          <Select
                            selectSize="sm"
                            value={mapping[f.key] ?? ''}
                            onChange={(e) => setMapping((m) => ({ ...m, [f.key]: e.target.value }))}
                            placeholder="Don’t import"
                            options={preview.headers.map((h) => ({ value: h, label: usedHeaders.has(h) && mapping[f.key] !== h ? `${h} (used)` : h }))}
                          />
                        </Field>
                      </motion.div>
                    )
                  })}
                </div>
                {missingRequired.length > 0 && (
                  <p className="flex items-center gap-2 text-[13px] text-amber-700 dark:text-amber-300">
                    <AlertTriangle className="size-4" /> Match a column to {missingRequired.map((f) => f.label).join(', ')} to continue.
                  </p>
                )}
                {error && <p className="text-[13px] text-rose-600 dark:text-rose-400">{error}</p>}
              </div>
            )}

            {step === 'review' && preview && (
              <div className="space-y-4">
                <div className="grid grid-cols-3 gap-3">
                  {(['new', 'duplicate', 'invalid'] as const).map((k, i) => (
                    <motion.div
                      key={k}
                      initial={{ opacity: 0, scale: 0.96 }}
                      animate={{ opacity: 1, scale: 1, transition: { delay: i * 0.06 } }}
                      className="rounded-xl border border-border bg-surface-2/40 p-3"
                      data-count={k}
                    >
                      <div className="text-2xl font-semibold tabular">{preview.counts[k]}</div>
                      <div className="text-xs text-fg-subtle">{k === 'new' ? 'New' : k === 'duplicate' ? 'Already in your CRM' : 'With errors (skipped)'}</div>
                    </motion.div>
                  ))}
                </div>
                {preview.counts.duplicate > 0 && (
                  <fieldset className="space-y-2">
                    <legend className="text-[13px] font-medium">Rows that match an existing {label.one}</legend>
                    <div className="grid gap-2 sm:grid-cols-3">
                      {DUP_MODES.map((m) => (
                        <label
                          key={m.value}
                          className={cn(
                            'cursor-pointer rounded-xl border p-3 text-[13px] transition-colors',
                            duplicates === m.value ? 'border-accent bg-accent-soft' : 'border-border hover:border-border-strong',
                          )}
                        >
                          <input type="radio" name="duplicates" value={m.value} checked={duplicates === m.value} onChange={() => setDuplicates(m.value)} className="sr-only" />
                          <span className="font-medium">{m.label}</span>
                          <span className="mt-0.5 block text-xs text-fg-subtle">{m.hint}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                )}
                <div className="max-h-72 overflow-auto rounded-xl border border-border">
                  <table className="w-full text-[13px]">
                    <thead className="sticky top-0 bg-surface-2 text-left text-[11px] uppercase tracking-wider text-fg-subtle">
                      <tr>
                        <th scope="col" className="px-3 py-2 font-semibold">
                          Row
                        </th>
                        <th scope="col" className="px-3 py-2 font-semibold">
                          {entity === 'prospects' ? 'Prospect' : 'Task'}
                        </th>
                        <th scope="col" className="px-3 py-2 font-semibold">
                          Status
                        </th>
                        <th scope="col" className="px-3 py-2 font-semibold">
                          Notes
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.rows.map((r) => {
                        const { main, sub } = rowLabel(entity, r.data)
                        return (
                          <tr key={r.row} className="border-t border-border" data-status={r.status}>
                            <td className="px-3 py-2 tabular text-fg-subtle">{r.row}</td>
                            <td className="px-3 py-2">
                              <span className="block font-medium">{main}</span>
                              {sub && <span className="block text-[11px] text-fg-subtle">{sub}</span>}
                            </td>
                            <td className="px-3 py-2">
                              <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>
                            </td>
                            <td className="px-3 py-2 text-xs text-fg-muted">
                              {r.errors.length > 0 ? (
                                <span className="text-rose-600 dark:text-rose-400">{r.errors.join('; ')}</span>
                              ) : r.duplicateOf ? (
                                `Matches ${r.duplicateOf.label}${r.duplicateOf.row ? ` (row ${r.duplicateOf.row})` : ''}`
                              ) : (
                                r.warnings.join('; ')
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
                {preview.totalRows > preview.rows.length && <p className="text-xs text-fg-subtle">Showing the first {preview.rows.length} of {preview.totalRows} rows; all are counted above.</p>}
              </div>
            )}

            {step === 'done' && result && (
              <div className="flex flex-col items-center gap-3 py-6 text-center">
                <motion.span initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 380, damping: 18 }} className="flex size-14 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="size-8" />
                </motion.span>
                <h3 className="text-lg font-semibold">Import complete</h3>
                <p className="text-sm text-fg-muted" data-testid="import-result">
                  {countOf(result.created, entity)} added
                  {result.updated > 0 && ` · ${result.updated} updated`}
                  {result.skipped > 0 && ` · ${result.skipped} skipped`}
                  {result.invalid > 0 && ` · ${result.invalid} with errors`}
                </p>
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      </div>
    </Dialog>
  )
}
