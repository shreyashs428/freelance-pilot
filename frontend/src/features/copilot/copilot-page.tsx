import { MessageSquare, PanelLeft, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState, type FormEvent } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { Button, ConfirmDialog, Drawer, Skeleton, Tooltip } from '@/components/ui'
import { useAiEnabled, useAiStatus, useConversations, useDeleteConversation, useRenameConversation } from '@/features/ai/hooks'
import { useDocumentTitle } from '@/hooks/use-document-title'
import { formatRelativeTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { Conversation, ID } from '@/types'
import { ChatView } from './chat-view'
import { useChatStore } from './chat-store'

function RenameField({ c, onDone }: { c: Conversation; onDone: () => void }) {
  const rename = useRenameConversation()
  const [title, setTitle] = useState(c.title)
  const submit = (e?: FormEvent) => {
    e?.preventDefault()
    const next = title.trim()
    if (next && next !== c.title) rename.mutate({ id: c.id, title: next })
    onDone()
  }
  return (
    <form onSubmit={submit} className="px-1 py-1">
      <input
        autoFocus
        value={title}
        maxLength={200}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={() => submit()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            onDone()
          }
        }}
        aria-label="Conversation title"
        className="w-full rounded-md border border-accent/50 bg-surface px-2 py-1.5 text-[13px] text-fg outline-none focus:ring-2 focus:ring-ring"
      />
    </form>
  )
}

function ConversationList({ onSelect, onNew }: { onSelect?: () => void; onNew: () => void }) {
  const conversations = useConversations()
  const current = useChatStore((s) => s.conversationId)
  const del = useDeleteConversation()
  const navigate = useNavigate()
  const reset = useChatStore((s) => s.reset)
  const [toDelete, setToDelete] = useState<Conversation | null>(null)
  const [editing, setEditing] = useState<ID | null>(null)

  return (
    <div className="flex h-full flex-col">
      <div className="p-3">
        <Button variant="secondary" leftIcon={<Plus />} className="w-full" onClick={onNew}>
          New chat
        </Button>
      </div>
      <nav aria-label="Conversations" className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {conversations.isLoading ? (
          <div className="space-y-2 p-1">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : (conversations.data ?? []).length === 0 ? (
          <p className="px-3 py-6 text-center text-xs text-fg-subtle">No conversations yet.</p>
        ) : (
          <ul className="space-y-0.5">
            <AnimatePresence initial={false}>
              {(conversations.data ?? []).map((c) => (
                <motion.li key={c.id} layout initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, height: 0 }} className="group relative">
                  {editing === c.id ? (
                    <RenameField c={c} onDone={() => setEditing(null)} />
                  ) : (
                  <>
                  <button
                    type="button"
                    onClick={() => {
                      navigate(`/copilot/${c.id}`)
                      onSelect?.()
                    }}
                    aria-current={current === c.id ? 'page' : undefined}
                    className={cn('flex w-full flex-col rounded-lg px-3 py-2 pr-16 text-left transition-colors', current === c.id ? 'bg-surface-2 text-fg' : 'text-fg-muted hover:bg-surface-2/60 hover:text-fg')}
                  >
                    <span className="truncate text-[13px] font-medium">{c.title || 'Untitled chat'}</span>
                    <span className="text-[11px] text-fg-subtle">{formatRelativeTime(c.updatedAt)}</span>
                  </button>
                  <div className="absolute right-1.5 top-1/2 flex -translate-y-1/2 gap-0.5">
                    <Tooltip content="Rename">
                      <button
                        type="button"
                        onClick={() => setEditing(c.id)}
                        aria-label={`Rename conversation ${c.title}`}
                        className="flex size-7 items-center justify-center rounded-md text-fg-subtle opacity-0 transition-opacity hover:bg-surface-3 hover:text-fg focus-visible:opacity-100 group-hover:opacity-100"
                      >
                        <Pencil className="size-3.5" />
                      </button>
                    </Tooltip>
                    <Tooltip content="Delete">
                      <button
                        type="button"
                        onClick={() => setToDelete(c)}
                        aria-label={`Delete conversation ${c.title}`}
                        className="flex size-7 items-center justify-center rounded-md text-fg-subtle opacity-0 transition-opacity hover:bg-surface-3 hover:text-rose-500 focus-visible:opacity-100 group-hover:opacity-100"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </Tooltip>
                  </div>
                  </>
                  )}
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        )}
      </nav>
      <ConfirmDialog
        open={!!toDelete}
        onClose={() => setToDelete(null)}
        title="Delete this conversation?"
        description={toDelete?.title}
        loading={del.isPending}
        onConfirm={() => {
          const c = toDelete!
          del.mutate(c.id, {
            onSuccess: () => {
              setToDelete(null)
              if (useChatStore.getState().conversationId === c.id) {
                reset()
                navigate('/copilot', { replace: true })
              }
            },
          })
        }}
      />
    </div>
  )
}

export default function CopilotPage() {
  useDocumentTitle('Copilot')
  const status = useAiStatus()
  const ai = useAiEnabled()
  const { conversationId: paramId } = useParams()
  const navigate = useNavigate()
  const storeId = useChatStore((s) => s.conversationId)
  const load = useChatStore((s) => s.load)
  const reset = useChatStore((s) => s.reset)
  const [listOpen, setListOpen] = useState(false)

  // URL → store
  useEffect(() => {
    if (paramId && paramId !== useChatStore.getState().conversationId) void load(paramId)
  }, [paramId, load])

  // store → URL (a new conversation got its id from the stream)
  useEffect(() => {
    if (storeId && !paramId) navigate(`/copilot/${storeId}`, { replace: true })
  }, [storeId, paramId, navigate])

  if (status.isSuccess && !ai) return <Navigate to="/" replace />

  const newChat = () => {
    reset()
    setListOpen(false)
    navigate('/copilot')
  }

  return (
    <div className="flex h-[calc(100dvh-3.5rem-3.5rem)] md:h-[calc(100dvh-3.5rem)]">
      <aside className="hidden w-64 shrink-0 border-r border-border lg:block">
        <ConversationList onNew={newChat} />
      </aside>
      <section className="flex min-w-0 flex-1 flex-col" aria-label="Copilot chat">
        <h1 className="sr-only">Copilot</h1>
        <div className="flex items-center gap-2 border-b border-border px-4 py-2.5 lg:hidden">
          <Button size="icon-sm" variant="ghost" aria-label="Show conversations" onClick={() => setListOpen(true)}>
            <PanelLeft />
          </Button>
          <Sparkles className="size-4 text-violet-500" />
          <span className="text-sm font-semibold">Copilot</span>
          <Button size="sm" variant="ghost" leftIcon={<MessageSquare />} className="ml-auto" onClick={newChat}>
            New
          </Button>
        </div>
        <div className="min-h-0 flex-1">
          <ChatView autoFocus />
        </div>
      </section>
      <Drawer open={listOpen} onClose={() => setListOpen(false)} side="left" title="Conversations" className="max-w-xs">
        <ConversationList onSelect={() => setListOpen(false)} onNew={newChat} />
      </Drawer>
    </div>
  )
}
