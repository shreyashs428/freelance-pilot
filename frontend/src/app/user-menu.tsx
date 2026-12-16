import { useQueryClient } from '@tanstack/react-query'
import { ChevronsUpDown, Keyboard, LogOut, Moon, Settings, Sun } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { Avatar, DropdownMenu } from '@/components/ui'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth'
import { resolveTheme, useThemeStore } from '@/stores/theme'
import { useUiStore } from '@/stores/ui'
import { useChatStore } from '@/features/copilot/chat-store'

export function useLogout() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  return () => {
    useChatStore.getState().reset()
    useAuthStore.getState().logout()
    qc.clear()
    navigate('/login', { replace: true })
  }
}

export function UserMenu({ collapsed, placement = 'top-start' }: { collapsed?: boolean; placement?: 'top-start' | 'bottom-end' }) {
  const user = useAuthStore((s) => s.user)
  const navigate = useNavigate()
  const theme = useThemeStore((s) => s.theme)
  const toggle = useThemeStore((s) => s.toggle)
  const logout = useLogout()
  const dark = resolveTheme(theme) === 'dark'
  return (
    <DropdownMenu
      label="Account"
      placement={placement}
      items={[
        { type: 'label', label: user?.email ?? 'Account' },
        { label: 'Settings', icon: <Settings />, onSelect: () => navigate('/settings') },
        { label: dark ? 'Light mode' : 'Dark mode', icon: dark ? <Sun /> : <Moon />, onSelect: toggle },
        { label: 'Keyboard shortcuts', icon: <Keyboard />, shortcut: '?', onSelect: () => useUiStore.getState().setShortcuts(true) },
        { type: 'separator' },
        { label: 'Log out', icon: <LogOut />, onSelect: logout, danger: true },
      ]}
      trigger={(p) => (
        <button
          {...p}
          type="button"
          aria-label="Open account menu"
          className={cn(
            'flex w-full items-center gap-2.5 rounded-lg p-1.5 text-left transition-colors hover:bg-surface-2',
            collapsed && 'justify-center',
          )}
        >
          <Avatar name={user?.name ?? 'You'} size="sm" />
          {!collapsed && (
            <>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">{user?.name ?? 'You'}</span>
                <span className="block truncate text-[11px] text-fg-subtle">{user?.email}</span>
              </span>
              <ChevronsUpDown className="size-3.5 text-fg-subtle" />
            </>
          )}
        </button>
      )}
    />
  )
}
