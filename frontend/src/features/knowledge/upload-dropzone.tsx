import { FileUp, UploadCloud } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Spinner } from '@/components/ui'
import { cn } from '@/lib/utils'
import { useUploadDoc } from './hooks'

export const ALLOWED_EXT = ['.txt', '.md', '.markdown', '.csv', '.json']
export const MAX_BYTES = 2 * 1024 * 1024

export function validateUpload(file: Pick<File, 'name' | 'size'>): string | null {
  const ext = file.name.slice(file.name.lastIndexOf('.')).toLowerCase()
  if (!ALLOWED_EXT.includes(ext)) return `${file.name}: only ${ALLOWED_EXT.join(', ')} files are supported`
  if (file.size > MAX_BYTES) return `${file.name} is larger than 2 MB`
  if (file.size === 0) return `${file.name} is empty`
  return null
}

export function UploadDropzone({ compact }: { compact?: boolean }) {
  const [over, setOver] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const upload = useUploadDoc()
  const [queue, setQueue] = useState(0)

  const handle = async (files: FileList | File[]) => {
    const list = Array.from(files)
    for (const f of list) {
      const err = validateUpload(f)
      if (err) {
        toast.error(err)
        continue
      }
      setQueue((q) => q + 1)
      try {
        await upload.mutateAsync({ file: f })
      } catch {
        /* toast handled in hook */
      } finally {
        setQueue((q) => q - 1)
      }
    }
  }

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        void handle(e.dataTransfer.files)
      }}
      className={cn(
        'relative flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-border bg-surface-2/40 text-center transition-colors',
        compact ? 'p-4' : 'p-8',
        over && 'border-accent bg-accent-soft',
      )}
    >
      <AnimatePresence mode="wait">
        {queue > 0 ? (
          <motion.div key="busy" initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} className="flex items-center gap-2 text-sm text-fg-muted">
            <Spinner className="text-accent" /> Uploading {queue} file{queue > 1 ? 's' : ''}…
          </motion.div>
        ) : (
          <motion.div key="idle" initial={{ opacity: 0 }} animate={{ opacity: 1, y: over ? -2 : 0 }} exit={{ opacity: 0 }} className="flex flex-col items-center gap-2">
            <span className={cn('flex size-10 items-center justify-center rounded-xl bg-surface text-fg-subtle shadow-soft transition-colors', over && 'text-accent')}>
              {over ? <FileUp className="size-5" /> : <UploadCloud className="size-5" />}
            </span>
            <p className="text-[13px]">
              <button type="button" onClick={() => input.current?.click()} className="font-medium text-accent hover:underline">
                Upload files
              </button>{' '}
              or drag and drop
            </p>
            <p className="text-[11px] text-fg-subtle">.txt, .md, .csv, .json · up to 2 MB</p>
          </motion.div>
        )}
      </AnimatePresence>
      <input
        ref={input}
        type="file"
        multiple
        accept={ALLOWED_EXT.join(',')}
        className="sr-only"
        aria-label="Upload knowledge files"
        onChange={(e) => {
          if (e.target.files) void handle(e.target.files)
          e.target.value = ''
        }}
      />
    </div>
  )
}
