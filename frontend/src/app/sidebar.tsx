import { PanelLeftClose, PanelLeftOpen, Search } from 'lucide-react'
import { motion } from 'motion/react'
import { NavLink } from 'react-router-dom'
import { Kbd, Tooltip } from '@/components/ui'
import { Logo } from '@/components/logo'
import { useAiEnabled } from '@/features/ai/hooks'
import { MOD_LABEL } from '@/hooks/use-hotkeys'
import { cn } from '@/lib/utils'
import { useUiStore } from '@/stores/ui'
import { NAV_ITEMS, SETTINGS_ITEM, type NavItem } from './nav'
import { useNavBadges } from './use-badges'
import { UserMenu } from './user-menu'

function NavRow({ item, collapsed, badge, onNavigate }: { item: NavItem; collapsed: boolean; badge?: number; onNavigate?: () => void }) {
  const Icon = item.icon
  const link = (
    <NavLink
      to={item.to}
      end={item.end}
      onClick={onNavigate}
      // Icon-only when collapsed: the tooltip is visual, so name the link explicitly.
      aria-label={collapsed ? (badge ? `${item.label}, ${badge} need attention` : item.label) : undefined}
      className={({ isActive }) =>
        cn(
          'group relative flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium outline-none transition-colors',
          collapsed && 'justify-center px-0',
          isActive ? 'text-fg' : 'text-fg-muted hover:bg-surface-2 hover:text-fg',
        )
      }
    >
      {({ isActive }) => (
        <>
          {isActive && (
            <motion.span
              layoutId="nav-active"
              className="absolute inset-0 rounded-lg border border-border bg-surface-2 shadow-soft"
              transition={{ type: 'spring', stiffness: 500, damping: 40 }}
            />
          )}
          <Icon className={cn('relative size-4 shrink-0', isActive ? 'text-accent' : '', item.ai && 'text-violet-500 dark:text-violet-400')} />
          {!collapsed && <span className="relative flex-1 truncate">{item.label}</span>}
          {!!badge && (
            <span
              className={cn(
                'relative rounded-full bg-rose-500/15 text-[10px] font-semibold tabular text-rose-600 dark:text-rose-400',
                collapsed ? 'absolute right-1 top-1 size-2 rounded-full bg-rose-500 p-0 text-[0px]' : 'px-1.5 py-0.5',
              )}
              aria-label={`${badge} need attention`}
            >
              {badge}
            </span>
          )}
        </>
      )}
    </NavLink>
  )
  return collapsed ? (
    <Tooltip content={`${item.label} · ${item.shortcut}`} placement="right" delay={100}>
      {link}
    </Tooltip>
  ) : (
    link
  )
}

export function SidebarContent({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  const ai = useAiEnabled()
  const badges = useNavBadges()
  const setPalette = useUiStore((s) => s.setPalette)
  const items = NAV_ITEMS.filter((i) => !i.ai || ai)
  return (
    <div className="flex h-full flex-col gap-3 p-3">
      <div className={cn('flex h-9 items-center px-1', collapsed && 'justify-center px-0')}>
        <Logo collapsed={collapsed} />
      </div>
      <button
        type="button"
        onClick={() => {
          onNavigate?.()
          setPalette(true)
        }}
        className={cn(
          'flex h-9 items-center gap-2 rounded-lg border border-border bg-surface px-2.5 text-[13px] text-fg-subtle shadow-soft transition-colors hover:border-border-strong hover:text-fg',
          collapsed && 'justify-center px-0',
        )}
        aria-label="Search or run a command"
      >
        <Search className="size-4 shrink-0" />
        {!collapsed && (
          <>
            <span className="flex-1 text-left">Search…</span>
            <Kbd>{MOD_LABEL}</Kbd>
            <Kbd>K</Kbd>
          </>
        )}
      </button>
      <nav aria-label="Main" className="flex flex-1 flex-col gap-0.5 overflow-y-auto">
        {items.map((item) => (
          <NavRow key={item.to} item={item} collapsed={collapsed} badge={badges[item.to]} onNavigate={onNavigate} />
        ))}
      </nav>
      <div className="flex flex-col gap-0.5 border-t border-border pt-3">
        <NavRow item={SETTINGS_ITEM} collapsed={collapsed} onNavigate={onNavigate} />
        <UserMenu collapsed={collapsed} />
      </div>
    </div>
  )
}

/** Desktop sidebar: full on lg (collapsible), icon rail on md, hidden on mobile. */
export function Sidebar() {
  const collapsedPref = useUiStore((s) => s.sidebarCollapsed)
  const toggle = useUiStore((s) => s.toggleSidebar)
  return (
    <aside
      className={cn(
        'group/sidebar sticky top-0 z-30 hidden h-dvh shrink-0 border-r border-border bg-bg transition-[width] duration-200 ease-out md:block',
        collapsedPref ? 'w-[68px]' : 'w-[68px] lg:w-60',
      )}
    >
      <div className="hidden h-full lg:block">
        <SidebarContent collapsed={collapsedPref} />
      </div>
      <div className="h-full lg:hidden">
        <SidebarContent collapsed />
      </div>
      <button
        type="button"
        onClick={toggle}
        aria-label={collapsedPref ? 'Expand sidebar' : 'Collapse sidebar'}
        className="absolute -right-3 top-14 hidden size-6 items-center justify-center rounded-full border border-border bg-surface text-fg-subtle opacity-0 shadow-soft transition-opacity hover:text-fg focus-visible:opacity-100 group-hover/sidebar:opacity-100 lg:flex"
      >
        {collapsedPref ? <PanelLeftOpen className="size-3.5" /> : <PanelLeftClose className="size-3.5" />}
      </button>
    </aside>
  )
}
