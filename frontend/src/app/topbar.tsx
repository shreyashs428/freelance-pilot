import { FileText, FolderPlus, Menu, Moon, Plus, Search, Sparkles, Sun, UserPlus, ListPlus, ReceiptText } from 'lucide-react'
import { Button, DropdownMenu, Tooltip } from '@/components/ui'
import { LogoMark } from '@/components/logo'
import { useAiEnabled } from '@/features/ai/hooks'
import { MOD_LABEL } from '@/hooks/use-hotkeys'
import { resolveTheme, useThemeStore } from '@/stores/theme'
import { useUiStore } from '@/stores/ui'
import { FocusChip } from '@/features/focus/focus-mode'
import { NotificationBell } from '@/features/notifications/notification-bell'
import { TimerPill } from './timer-pill'
import { UserMenu } from './user-menu'

export function Topbar() {
  const ai = useAiEnabled()
  const theme = useThemeStore((s) => s.theme)
  const toggleTheme = useThemeStore((s) => s.toggle)
  const ui = useUiStore()
  const dark = resolveTheme(theme) === 'dark'

  return (
    <header className="glass sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-border px-3 sm:px-4 lg:px-6">
      <Button variant="ghost" size="icon-sm" className="md:hidden" onClick={() => ui.setMobileNav(true)} aria-label="Open navigation">
        <Menu />
      </Button>
      <LogoMark className="size-6 md:hidden" />
      <button
        type="button"
        onClick={() => ui.setPalette(true)}
        className="ml-1 flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-[13px] text-fg-subtle transition-colors hover:bg-surface-2 hover:text-fg sm:max-w-xs md:ml-0"
        aria-label="Search or run a command"
      >
        <Search className="size-4 shrink-0" />
        <span className="truncate">Search or jump to…</span>
        <span className="ml-auto hidden text-[11px] sm:inline">{MOD_LABEL} K</span>
      </button>
      <div className="ml-auto flex items-center gap-1.5">
        <FocusChip />
        <TimerPill />
        <NotificationBell />
        <DropdownMenu
          label="Create"
          items={[
            { label: 'New task', icon: <ListPlus />, shortcut: 'N', onSelect: () => ui.openCreate('task') },
            { label: 'New prospect', icon: <UserPlus />, shortcut: '⇧N', onSelect: () => ui.openCreate('prospect') },
            { label: 'New project', icon: <FolderPlus />, onSelect: () => ui.openCreate('project') },
            { label: 'New document', icon: <FileText />, onSelect: () => ui.openCreate('doc') },
            { label: 'New invoice', icon: <ReceiptText />, onSelect: () => ui.openCreate('invoice') },
          ]}
          trigger={(p) => (
            <Button {...p} variant="primary" size="sm" leftIcon={<Plus />} aria-label="Create new" className="max-sm:size-8 max-sm:px-0">
              <span className="hidden sm:inline">New</span>
            </Button>
          )}
        />
        <Tooltip content={dark ? 'Light mode' : 'Dark mode'}>
          <Button variant="ghost" size="icon-sm" onClick={toggleTheme} aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'} className="hidden sm:inline-flex">
            {dark ? <Sun /> : <Moon />}
          </Button>
        </Tooltip>
        {ai && (
          <Tooltip content={`Copilot · ${MOD_LABEL} J`}>
            <Button variant="ghost" size="icon-sm" onClick={ui.toggleCopilot} aria-label="Toggle AI copilot" className="hidden text-violet-500 md:inline-flex dark:text-violet-400">
              <Sparkles />
            </Button>
          </Tooltip>
        )}
        <div className="md:hidden">
          <UserMenu collapsed placement="bottom-end" />
        </div>
      </div>
    </header>
  )
}
