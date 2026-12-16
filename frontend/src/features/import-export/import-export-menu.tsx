import { Download, FileUp, MoreHorizontal } from 'lucide-react'
import { useState } from 'react'
import { Button, DropdownMenu } from '@/components/ui'
import type { ImportEntity } from '@/types'
import { useExportCsv } from './hooks'
import { ImportDialog } from './import-dialog'

/** "⋯" menu with CSV import (wizard) and export for a list page. */
export function ImportExportMenu({ entity }: { entity: ImportEntity }) {
  const [open, setOpen] = useState(false)
  const exportCsv = useExportCsv()
  return (
    <>
      <DropdownMenu
        label={`${entity === 'prospects' ? 'Prospect' : 'Task'} data`}
        items={[
          { label: 'Import from CSV…', icon: <FileUp />, onSelect: () => setOpen(true) },
          { label: exportCsv.isPending ? 'Exporting…' : 'Export to CSV', icon: <Download />, onSelect: () => exportCsv.mutate(entity) },
        ]}
        trigger={(tp) => (
          <Button {...tp} size="icon" variant="secondary" aria-label="Import or export">
            <MoreHorizontal />
          </Button>
        )}
      />
      <ImportDialog entity={entity} open={open} onClose={() => setOpen(false)} />
    </>
  )
}
