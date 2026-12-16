import {
  BellRing,
  BookOpenText,
  CalendarDays,
  ChartNoAxesCombined,
  FolderKanban,
  LayoutDashboard,
  ListChecks,
  ReceiptText,
  Settings,
  Sparkles,
  Timer,
  Users,
  type LucideIcon,
} from 'lucide-react'

export interface NavItem {
  to: string
  label: string
  icon: LucideIcon
  shortcut: string
  end?: boolean
  ai?: boolean
}

export const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, shortcut: 'g d', end: true },
  { to: '/tasks', label: 'Tasks', icon: ListChecks, shortcut: 'g t' },
  { to: '/calendar', label: 'Calendar', icon: CalendarDays, shortcut: 'g a' },
  { to: '/prospects', label: 'Prospects', icon: Users, shortcut: 'g p' },
  { to: '/pipeline', label: 'Pipeline', icon: ChartNoAxesCombined, shortcut: 'g l' },
  { to: '/follow-ups', label: 'Follow-ups', icon: BellRing, shortcut: 'g f' },
  { to: '/projects', label: 'Projects', icon: FolderKanban, shortcut: 'g j' },
  { to: '/time', label: 'Time', icon: Timer, shortcut: 'g i' },
  { to: '/invoices', label: 'Invoices', icon: ReceiptText, shortcut: 'g b' },
  { to: '/knowledge', label: 'Knowledge', icon: BookOpenText, shortcut: 'g k' },
  { to: '/copilot', label: 'Copilot', icon: Sparkles, shortcut: 'g c', ai: true },
]

export const SETTINGS_ITEM: NavItem = { to: '/settings', label: 'Settings', icon: Settings, shortcut: 'g s' }

export const MOBILE_TABS = ['/', '/tasks', '/prospects', '/time']
