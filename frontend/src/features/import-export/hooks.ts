import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { describeRecurrence, normalizeRecurrence } from '@/lib/recurrence'
import { toastError } from '@/lib/optimistic'
import { invalidateScopes } from '@/lib/query-client'
import { SCOPES } from '@/lib/query-keys'
import type { ImportDuplicateMode, ImportEntity, RecurrenceInput } from '@/types'

/** Saves a Blob through a temporary object URL (works in every modern browser, no extra package). */
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const ENTITY_LABEL: Record<ImportEntity, { one: string; many: string }> = {
  prospects: { one: 'prospect', many: 'prospects' },
  tasks: { one: 'task', many: 'tasks' },
}

export function useExportCsv() {
  return useMutation({
    mutationFn: (entity: ImportEntity) => api.importExport.exportCsv(entity),
    onSuccess: ({ filename, blob }) => {
      downloadBlob(blob, filename)
      toast.success('Export ready', { description: filename })
    },
    onError: (e) => toastError(e, 'Couldn’t export'),
  })
}

export function useImportPreview(entity: ImportEntity) {
  return useMutation({
    mutationFn: ({ csv, mapping }: { csv: string; mapping?: Record<string, string> }) => api.importExport.preview(entity, csv, mapping),
  })
}

export function useImportCommit(entity: ImportEntity) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ csv, mapping, duplicates }: { csv: string; mapping: Record<string, string>; duplicates: ImportDuplicateMode }) =>
      api.importExport.commit(entity, csv, mapping, duplicates),
    onSuccess: () => invalidateScopes(qc, entity === 'prospects' ? SCOPES.prospects : SCOPES.tasks),
    onError: (e) => toastError(e, 'Import failed: nothing was saved'),
  })
}

/** Plural-aware count, e.g. "3 prospects". */
export const countOf = (n: number, entity: ImportEntity) => `${n} ${n === 1 ? ENTITY_LABEL[entity].one : ENTITY_LABEL[entity].many}`

/** A parsed cell as the user wrote it: lists joined, a repeat rule (tasks' "Repeats") in words. */
export function sampleText(value: unknown): string {
  if (Array.isArray(value)) return value.join(', ')
  if (value && typeof value === 'object') {
    if ('freq' in value) return describeRecurrence(normalizeRecurrence(value as RecurrenceInput, null))
    return JSON.stringify(value)
  }
  return String(value)
}
