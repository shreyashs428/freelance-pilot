import { AlertTriangle, Bell, BellOff, CheckCheck, Clock, FolderKanban, ListChecks, ReceiptText, UserRound } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { Button, Skeleton, Tooltip } from '@/components/ui'
import { useFloating } from '@/components/ui/use-floating'
import { useClickOutside } from '@/hooks/use-click-outside'
import { formatRelativeTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { AppNotification } from '@/types'
import { useMarkNotifications, useNotifications } from './hooks'

const ENTITY_ICON = { task: ListChecks, follow_up: UserRound, invoice: ReceiptText, time_entry: Clock, project: FolderKanban }
const SEVERITY = {
  danger: 'bg-rose-500/10 text-rose-600 dark:text-rose-400',
  warning: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
  info: 'bg-sky-500/10 text-sky-600 dark:text-sky-400',
}

type Tab = 'unread' | 'all'

/** Top-bar inbox for what needs attention: overdue work, follow-ups due today, late invoices, long timers. */
export function NotificationBell() {
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<Tab>('unread')
  const id = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const { pos } = useFloating(triggerRef, panelRef, open, 'bottom-end')
  const close = useCallback(() => setOpen(false), [])
  const refs = useMemo(() => [triggerRef, panelRef], [])
  useClickOutside(refs, close, open)
  const feed = useNotifications()
  const mark = useMarkNotifications()
  const navigate = useNavigate()
  const unread = feed.data?.unread ?? 0
  const items = (feed.data?.items ?? []).filter((n) => tab === 'all' || !n.read)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const openItem = (n: AppNotification) => {
    if (!n.read) mark.mutate({ ids: [n.id], read: true })
    setOpen(false)
    navigate(n.href)
  }

  return (
    <>
      <Tooltip content="Notifications">
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-controls={id}
          aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
          className="relative grid size-8 place-items-center rounded-lg text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg"
        >
          <motion.span key={unread} animate={unread ? { rotate: [0, -14, 12, -8, 0] } : undefined} transition={{ duration: 0.5 }}>
            <Bell className="size-4" />
          </motion.span>
          <AnimatePresence>
            {unread > 0 && (
              <motion.span
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                exit={{ scale: 0 }}
                transition={{ type: 'spring', stiffness: 600, damping: 24 }}
                className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-rose-500 px-1 text-[10px] font-semibold leading-none text-white ring-2 ring-bg tabular"
              >
                {unread > 9 ? '9+' : unread}
              </motion.span>
            )}
          </AnimatePresence>
        </button>
      </Tooltip>
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {open && (
              <motion.div
                ref={panelRef}
                id={id}
                role="dialog"
                aria-label="Notifications"
                initial={{ opacity: 0, y: -6, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.98 }}
                transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                style={{ position: 'fixed', top: pos?.top ?? -9999, left: pos?.left ?? -9999 }}
                className="glass z-[90] flex max-h-[min(32rem,80dvh)] w-[min(24rem,calc(100vw-1rem))] flex-col overflow-hidden rounded-2xl border border-border shadow-pop"
              >
                <div className="flex items-center gap-2 border-b border-border px-3 py-2">
                  <h2 className="text-sm font-semibold">Notifications</h2>
                  <div className="ml-2 flex rounded-lg bg-surface-2 p-0.5 text-xs" role="tablist">
                    {(['unread', 'all'] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        role="tab"
                        aria-selected={tab === t}
                        onClick={() => setTab(t)}
                        className={cn('rounded-md px-2 py-0.5 font-medium capitalize transition-colors', tab === t ? 'bg-surface text-fg shadow-soft' : 'text-fg-subtle hover:text-fg')}
                      >
                        {t}
                        {t === 'unread' && unread > 0 && <span className="ml-1 tabular text-fg-subtle">{unread}</span>}
                      </button>
                    ))}
                  </div>
                  <Button size="xs" variant="ghost" className="ml-auto" leftIcon={<CheckCheck />} disabled={!unread} onClick={() => mark.mutate({ ids: 'all', read: true })}>
                    Mark all read
                  </Button>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto p-1">
                  {feed.isLoading && (
                    <div className="space-y-2 p-2">
                      {Array.from({ length: 4 }, (_, i) => (
                        <Skeleton key={i} className="h-12" />
                      ))}
                    </div>
                  )}
                  {feed.isError && (
                    <p className="flex items-center gap-2 p-4 text-[13px] text-rose-600 dark:text-rose-400">
                      <AlertTriangle className="size-4" /> Notifications couldn’t be loaded.
                    </p>
                  )}
                  {feed.data && items.length === 0 && (
                    <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
                      <span className="grid size-10 place-items-center rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                        {tab === 'unread' ? <CheckCheck className="size-5" /> : <BellOff className="size-5" />}
                      </span>
                      <p className="text-sm font-medium">{tab === 'unread' ? 'You’re all caught up' : 'Nothing needs attention'}</p>
                      <p className="text-xs text-fg-subtle">Overdue work, today’s follow-ups and late invoices show up here.</p>
                    </div>
                  )}
                  <ul>
                    <AnimatePresence initial={false}>
                      {items.map((n) => {
                        const Icon = ENTITY_ICON[n.entity.type]
                        return (
                          <motion.li key={n.id} layout initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                            <div className={cn('group flex items-start gap-2.5 rounded-xl px-2.5 py-2 transition-colors hover:bg-surface-2', !n.read && 'bg-accent-soft/40')}>
                              <span className={cn('mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg', SEVERITY[n.severity])}>
                                <Icon className="size-3.5" />
                              </span>
                              <button type="button" onClick={() => openItem(n)} className="min-w-0 flex-1 text-left">
                                <span className={cn('line-clamp-2 text-[13px]', n.read ? 'text-fg-muted' : 'font-medium text-fg')}>{n.title}</span>
                                <span className="mt-0.5 block truncate text-xs text-fg-subtle">
                                  {n.body} · {formatRelativeTime(n.at)}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => mark.mutate({ ids: [n.id], read: !n.read })}
                                aria-label={n.read ? `Mark “${n.title}” unread` : `Mark “${n.title}” read`}
                                title={n.read ? 'Mark unread' : 'Mark read'}
                                className="mt-1 grid size-5 shrink-0 place-items-center rounded-full opacity-60 transition-opacity hover:opacity-100 group-hover:opacity-100"
                              >
                                <span className={cn('size-2 rounded-full', n.read ? 'ring-1 ring-fg-subtle' : 'bg-accent')} />
                              </button>
                            </div>
                          </motion.li>
                        )
                      })}
                    </AnimatePresence>
                  </ul>
                </div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </>
  )
}
