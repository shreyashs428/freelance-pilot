import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { toastError } from '@/lib/optimistic'
import { invalidateScopes } from '@/lib/query-client'
import { qk, SCOPES } from '@/lib/query-keys'
import type { ID, InvoiceDetail, InvoiceFilters, InvoiceInput, InvoicePatch, UnbilledFilters } from '@/types'

export function useInvoices(filters: InvoiceFilters = {}) {
  return useQuery({ queryKey: qk.invoices(filters), queryFn: () => api.invoices.list(filters), placeholderData: keepPreviousData })
}

export function useInvoice(id: ID | undefined) {
  return useQuery({ queryKey: qk.invoice(id ?? ''), queryFn: () => api.invoices.get(id as ID), enabled: !!id })
}

export function useInvoiceSummary() {
  return useQuery({ queryKey: qk.invoiceSummary, queryFn: () => api.invoices.summary(), staleTime: 20_000 })
}

export function useUnbilled(filters: UnbilledFilters, enabled = true) {
  return useQuery({ queryKey: qk.unbilled(filters), queryFn: () => api.invoices.unbilled(filters), enabled, placeholderData: keepPreviousData })
}

export function useCreateInvoice() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: InvoiceInput) => api.invoices.create(input),
    onSuccess: (inv) => {
      qc.setQueryData(qk.invoice(inv.id), inv)
      invalidateScopes(qc, SCOPES.invoices)
      toast.success(`Draft ${inv.number} created`, { description: `${inv.clientCompany ?? inv.clientName} · ${inv.itemCount} line${inv.itemCount === 1 ? '' : 's'}` })
    },
    onError: (e) => toastError(e, 'Couldn’t create the invoice'),
  })
}

const STATUS_TOAST: Record<string, string> = { sent: 'Marked as sent', paid: 'Marked as paid', draft: 'Reverted to draft' }

export function useUpdateInvoice() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, patch }: { id: ID; patch: InvoicePatch }) => api.invoices.update(id, patch),
    onSuccess: (inv: InvoiceDetail, { patch }) => {
      qc.setQueryData(qk.invoice(inv.id), inv)
      invalidateScopes(qc, SCOPES.invoices)
      toast.success(patch.status ? STATUS_TOAST[patch.status] : 'Invoice saved', { description: inv.number })
    },
    onError: (e) => toastError(e, 'Couldn’t update the invoice'),
  })
}

export function useDeleteInvoice() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: ID) => api.invoices.remove(id),
    onSuccess: (_r, id) => {
      qc.removeQueries({ queryKey: qk.invoice(id) })
      invalidateScopes(qc, SCOPES.invoices)
      toast.success('Draft deleted', { description: 'Its time entries are unbilled again.' })
    },
    onError: (e) => toastError(e, 'Couldn’t delete the invoice'),
  })
}
