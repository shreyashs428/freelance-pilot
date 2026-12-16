import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Command } from 'cmdk'
import {
  ArrowRight,
  CornerDownLeft,
  FileText,
  FolderKanban,
  FolderPlus,
  ListPlus,
  Moon,
  ReceiptText,
  Play,
  Search,
  Sparkles,
  Square,
  SquareCheck,
  Sun,
  Target,
  UserPlus,
  UserRound,
  Keyboard,
  FileSpreadsheet,
} from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Dialog, Kbd, Spinner } from '@/components/ui'
import { useAiEnabled } from '@/features/ai/hooks'
import { useChatStore } from '@/features/copilot/chat-store'
import { openOrStartFocus, useFocusStore } from '@/features/focus/focus-store'
import { useRunningTimer, useStartTimer, useStopTimer } from '@/features/time/hooks'
import { useDebounce } from '@/hooks/use-debounce'
import { api } from '@/lib/api'
import { STAGE_META, STATUS_META } from '@/lib/constants'
import { qk } from '@/lib/query-keys'
import { resolveTheme, useThemeStore } from '@/stores/theme'
import { useUiStore } from '@/stores/ui'
import type { TaskDetail } from '@/types'
import { NAV_ITEMS, SETTINGS_ITEM } from './nav'

function Item({ value, onSelect, icon, children, hint, keywords }: { value: string; onSelect: () => void; icon: ReactNode; children: ReactNode; hint?: ReactNode; keywords?: string[] }) {
  return (
    <Command.Item
      value={value}
      keywords={keywords}
      onSelect={onSelect}
      className="group flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-[13px] text-fg-muted outline-none transition-colors data-[selected=true]:bg-surface-2 data-[selected=true]:text-fg [&_svg]:size-4"
    >
      <span className="text-fg-subtle group-data-[selected=true]:text-accent">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {hint && <span className="shrink-0 text-[11px] text-fg-subtle">{hint}</span>}
    </Command.Item>
  )
}

const groupClass =
  'px-1.5 [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-fg-subtle'

export function CommandPalette() {
  const open = useUiStore((s) => s.paletteOpen)
  const setOpen = useUiStore((s) => s.setPalette)
  const [search, setSearch] = useState('')
  const debounced = useDebounce(search.trim(), 200)
  const navigate = useNavigate()
  const ai = useAiEnabled()
  const theme = useThemeStore((s) => s.theme)
  const toggleTheme = useThemeStore((s) => s.toggle)
  const { data: running } = useRunningTimer()
  const start = useStartTimer()
  const stop = useStopTimer()
  const qc = useQueryClient()
  const focusRunning = useFocusStore((s) => !!s.session)
  const openTaskId = useUiStore((s) => s.taskId)

  useEffect(() => {
    if (!open) setSearch('')
  }, [open])

  const results = useQuery({
    queryKey: qk.search(debounced),
    queryFn: ({ signal }) => api.search(debounced, signal),
    enabled: open && debounced.length >= 2,
    staleTime: 10_000,
    placeholderData: (prev) => prev,
  })

  const run = (fn: () => void) => {
    setOpen(false)
    fn()
  }
  const ui = useUiStore.getState
  const showResults = debounced.length >= 2 && results.data
  const total = showResults ? results.data!.tasks.length + results.data!.prospects.length + results.data!.projects.length : 0

  return (
    <Dialog open={open} onClose={() => setOpen(false)} ariaLabel="Command palette" size="lg" position="top" hideClose className="glass max-w-xl">
      <Command label="Command palette" loop className="flex max-h-[min(70vh,560px)] flex-col">
        <div className="flex items-center gap-2 border-b border-border px-4">
          <Search className="size-4 shrink-0 text-fg-subtle" />
          <Command.Input
            value={search}
            onValueChange={setSearch}
            placeholder="Search or type a command…"
            className="h-12 w-full bg-transparent text-[15px] text-fg outline-none placeholder:text-fg-subtle"
            data-autofocus
          />
          {results.isFetching && <Spinner className="text-fg-subtle" />}
          <Kbd>Esc</Kbd>
        </div>
        <Command.List className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2">
          <Command.Empty className="px-4 py-10 text-center text-sm text-fg-subtle">
            {results.isFetching ? 'Searching…' : 'No results. Try a different search.'}
          </Command.Empty>

          {ai && search.trim() && (
            <Command.Group heading="Copilot" className={groupClass}>
              <Item
                value={`ask-copilot ${search}`}
                icon={<Sparkles className="text-violet-500" />}
                hint={<CornerDownLeft className="size-3.5" />}
                onSelect={() =>
                  run(() => {
                    ui().setCopilot(true)
                    void useChatStore.getState().send(search, { page: window.location.pathname })
                  })
                }
              >
                Ask Copilot: <span className="font-medium text-fg">{search}</span>
              </Item>
            </Command.Group>
          )}

          {showResults && total > 0 && (
            <>
              {results.data!.tasks.length > 0 && (
                <Command.Group heading="Tasks" className={groupClass}>
                  {results.data!.tasks.map((t) => (
                    <Item key={t.id} value={`${debounced} task ${t.title} ${t.id}`} icon={<SquareCheck />} hint={STATUS_META[t.status].label} onSelect={() => run(() => ui().openTask(t.id))}>
                      {t.title}
                    </Item>
                  ))}
                </Command.Group>
              )}
              {results.data!.prospects.length > 0 && (
                <Command.Group heading="Prospects" className={groupClass}>
                  {results.data!.prospects.map((p) => (
                    <Item
                      key={p.id}
                      value={`${debounced} prospect ${p.name} ${p.company ?? ''} ${p.id}`}
                      icon={<UserRound />}
                      hint={STAGE_META[p.stage].label}
                      onSelect={() => run(() => navigate(`/prospects/${p.id}`))}
                    >
                      {p.name}
                      {p.company && <span className="text-fg-subtle"> · {p.company}</span>}
                    </Item>
                  ))}
                </Command.Group>
              )}
              {results.data!.projects.length > 0 && (
                <Command.Group heading="Projects" className={groupClass}>
                  {results.data!.projects.map((p) => (
                    <Item key={p.id} value={`${debounced} project ${p.name} ${p.id}`} icon={<FolderKanban />} onSelect={() => run(() => navigate(`/projects/${p.id}`))}>
                      <span className="mr-2 inline-block size-2 rounded-full" style={{ background: p.color }} />
                      {p.name}
                    </Item>
                  ))}
                </Command.Group>
              )}
            </>
          )}

          <Command.Group heading="Create" className={groupClass}>
            <Item value="new task" icon={<ListPlus />} hint="N" onSelect={() => run(() => ui().openCreate('task'))}>
              New task
            </Item>
            <Item value="new prospect lead client" icon={<UserPlus />} hint="⇧N" onSelect={() => run(() => ui().openCreate('prospect'))}>
              New prospect
            </Item>
            <Item value="new project" icon={<FolderPlus />} onSelect={() => run(() => ui().openCreate('project'))}>
              New project
            </Item>
            <Item value="new document knowledge doc" icon={<FileText />} onSelect={() => run(() => ui().openCreate('doc'))}>
              New document
            </Item>
            <Item value="new invoice bill client billing" icon={<ReceiptText />} onSelect={() => run(() => ui().openCreate('invoice'))}>
              New invoice
            </Item>
          </Command.Group>

          <Command.Group heading="Actions" className={groupClass}>
            {running ? (
              <Item value="stop timer" icon={<Square />} hint="S" onSelect={() => run(() => stop.mutate())}>
                Stop timer
              </Item>
            ) : (
              <Item value="start timer" icon={<Play />} hint="S" onSelect={() => run(() => start.mutate({ billable: true }))}>
                Start timer
              </Item>
            )}
            <Item
              value="focus mode pomodoro deep work concentrate"
              icon={<Target />}
              hint="F"
              onSelect={() => run(() => openOrStartFocus(openTaskId ? qc.getQueryData<TaskDetail>(qk.task(openTaskId)) : undefined))}
            >
              {focusRunning ? 'Open the focus session' : 'Start a focus session'}
            </Item>
            <Item value="toggle theme dark light mode" icon={resolveTheme(theme) === 'dark' ? <Sun /> : <Moon />} hint="T" onSelect={() => run(toggleTheme)}>
              Switch to {resolveTheme(theme) === 'dark' ? 'light' : 'dark'} mode
            </Item>
            <Item value="keyboard shortcuts help" icon={<Keyboard />} hint="?" onSelect={() => run(() => ui().setShortcuts(true))}>
              Keyboard shortcuts
            </Item>
            {ai && (
              <Item value="open copilot ai assistant" icon={<Sparkles />} onSelect={() => run(() => ui().setCopilot(true))}>
                Open Copilot panel
              </Item>
            )}
          </Command.Group>

          <Command.Group heading="Navigate" className={groupClass}>
            {[...NAV_ITEMS.filter((i) => !i.ai || ai), SETTINGS_ITEM].map((item) => {
              const Icon = item.icon
              return (
                <Item key={item.to} value={`go to ${item.label}`} icon={<Icon />} hint={item.shortcut.toUpperCase()} onSelect={() => run(() => navigate(item.to))}>
                  Go to {item.label}
                </Item>
              )
            })}
            <Item value="timesheet report hours client export csv" icon={<FileSpreadsheet />} onSelect={() => run(() => navigate('/timesheet'))}>
              Open timesheet
            </Item>
          </Command.Group>
        </Command.List>
        <div className="flex items-center gap-3 border-t border-border px-4 py-2 text-[11px] text-fg-subtle">
          <span className="flex items-center gap-1">
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd> navigate
          </span>
          <span className="flex items-center gap-1">
            <Kbd>↵</Kbd> select
          </span>
          <span className="ml-auto flex items-center gap-1">
            FreelancePilot <ArrowRight className="size-3" />
          </span>
        </div>
      </Command>
    </Dialog>
  )
}
