import { InvoiceComposer } from '@/features/invoices/invoice-composer'
import { DocEditorDialog } from '@/features/knowledge/doc-editor-dialog'
import { ProjectFormDialog } from '@/features/projects/project-form-dialog'
import { ProspectFormDialog } from '@/features/prospects/prospect-form-dialog'
import { TaskFormDialog } from '@/features/tasks/task-form-dialog'
import { useUiStore } from '@/stores/ui'

/** Create dialogs reachable from anywhere (topbar "New", command palette, shortcuts). */
export function GlobalCreateDialogs() {
  const create = useUiStore((s) => s.create)
  const close = useUiStore((s) => s.closeCreate)
  return (
    <>
      <TaskFormDialog open={create?.kind === 'task'} onClose={close} defaults={create?.defaults} />
      <ProspectFormDialog open={create?.kind === 'prospect'} onClose={close} defaults={create?.defaults} />
      <ProjectFormDialog open={create?.kind === 'project'} onClose={close} defaults={create?.defaults} />
      <DocEditorDialog open={create?.kind === 'doc'} onClose={close} defaults={create?.defaults} />
      <InvoiceComposer open={create?.kind === 'invoice'} onClose={close} defaults={create?.defaults} />
    </>
  )
}
