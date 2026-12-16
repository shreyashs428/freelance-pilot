import { ArrowLeft, FolderKanban, Pencil, Trash2, UserRound } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Markdown } from '@/components/markdown'
import { Page } from '@/components/page'
import { Badge, Button, Card, CardBody, ConfirmDialog, EmptyState, Skeleton, Tag } from '@/components/ui'
import { useDocumentTitle } from '@/hooks/use-document-title'
import { KIND_META } from '@/lib/constants'
import { formatDateTime, formatRelativeTime } from '@/lib/format'
import { DocEditorDialog } from './doc-editor-dialog'
import { useDeleteDoc, useKnowledgeDoc } from './hooks'
import { LoadError } from '@/components/load-error'
import { isNotFound } from '@/lib/api'

export default function KnowledgeDocPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const doc = useKnowledgeDoc(id)
  const d = doc.data
  useDocumentTitle(d?.title ?? 'Document')
  const del = useDeleteDoc()
  const [editOpen, setEditOpen] = useState(false)
  const [confirm, setConfirm] = useState(false)

  if (doc.isLoading)
    return (
      <Page title="Document">
        <Skeleton className="mb-4 h-8 w-2/3" />
        <Skeleton className="h-96 rounded-xl" />
      </Page>
    )
  if (!d && doc.isError && !isNotFound(doc.error))
    return (
      <Page title="Document">
        <LoadError what="this document" error={doc.error} onRetry={() => doc.refetch()} />
      </Page>
    )
  if (!d || isNotFound(doc.error))
    return (
      <Page title="Document not found">
        <EmptyState title="Document not found" action={<Button onClick={() => navigate('/knowledge')}>Back to knowledge</Button>} />
      </Page>
    )

  const isCode = /\.(json|csv)$/i.test(d.title)

  return (
    <Page title={d.title}>
      <Link to="/knowledge" className="mb-4 inline-flex items-center gap-1 text-[13px] text-fg-subtle hover:text-fg">
        <ArrowLeft className="size-3.5" /> Knowledge
      </Link>
      <div className="grid gap-4 lg:grid-cols-[1fr_260px]">
        <Card className="min-w-0">
          <CardBody className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <Badge className={KIND_META[d.kind].className}>{KIND_META[d.kind].label}</Badge>
                <h1 className="mt-2 text-xl font-semibold tracking-tight sm:text-2xl">{d.title}</h1>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" leftIcon={<Pencil />} onClick={() => setEditOpen(true)}>
                  Edit
                </Button>
                <Button size="icon-sm" variant="ghost" aria-label="Delete document" className="hover:text-rose-500" onClick={() => setConfirm(true)}>
                  <Trash2 />
                </Button>
              </div>
            </div>
            <div className="border-t border-border pt-4">
              {isCode ? <pre className="overflow-x-auto rounded-lg bg-surface-2 p-4 font-mono text-xs">{d.content}</pre> : <Markdown className="text-[15px]">{d.content}</Markdown>}
            </div>
          </CardBody>
        </Card>
        <Card className="h-fit">
          <CardBody className="space-y-4 text-[13px]">
            <div>
              <div className="text-xs text-fg-subtle">Words</div>
              <div className="font-semibold tabular">{d.wordCount.toLocaleString()}</div>
            </div>
            {d.prospectId && (
              <div>
                <div className="text-xs text-fg-subtle">Prospect</div>
                <Link to={`/prospects/${d.prospectId}`} className="flex items-center gap-1 font-medium hover:text-accent">
                  <UserRound className="size-3.5" /> {d.prospectName}
                </Link>
              </div>
            )}
            {d.projectId && (
              <div>
                <div className="text-xs text-fg-subtle">Project</div>
                <Link to={`/projects/${d.projectId}`} className="flex items-center gap-1 font-medium hover:text-accent">
                  <FolderKanban className="size-3.5" /> {d.projectName}
                </Link>
              </div>
            )}
            {d.tags.length > 0 && (
              <div>
                <div className="mb-1 text-xs text-fg-subtle">Tags</div>
                <div className="flex flex-wrap gap-1">
                  {d.tags.map((t) => (
                    <Tag key={t}>{t}</Tag>
                  ))}
                </div>
              </div>
            )}
            <div>
              <div className="text-xs text-fg-subtle">Updated</div>
              <div title={formatDateTime(d.updatedAt)}>{formatRelativeTime(d.updatedAt)}</div>
            </div>
            <div>
              <div className="text-xs text-fg-subtle">Created</div>
              <div>{formatDateTime(d.createdAt)}</div>
            </div>
          </CardBody>
        </Card>
      </div>
      <DocEditorDialog open={editOpen} onClose={() => setEditOpen(false)} doc={d} />
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title="Delete this document?"
        description="It will also be removed from the copilot’s knowledge index."
        loading={del.isPending}
        onConfirm={() => del.mutate(d.id, { onSuccess: () => navigate('/knowledge', { replace: true }) })}
      />
    </Page>
  )
}
