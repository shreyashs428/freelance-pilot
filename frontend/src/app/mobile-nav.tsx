import { MoreHorizontal } from 'lucide-react'
import { motion } from 'motion/react'
import { NavLink } from 'react-router-dom'
import { Drawer } from '@/components/ui'
import { cn } from '@/lib/utils'
import { useUiStore } from '@/stores/ui'
import { MOBILE_TABS, NAV_ITEMS } from './nav'
import { SidebarContent } from './sidebar'

export function MobileNavDrawer() {
  const open = useUiStore((s) => s.mobileNavOpen)
  const setOpen = useUiStore((s) => s.setMobileNav)
  return (
    <Drawer open={open} onClose={() => setOpen(false)} side="left" ariaLabel="Navigation" className="max-w-[280px]">
      <SidebarContent collapsed={false} onNavigate={() => setOpen(false)} />
    </Drawer>
  )
}

export function MobileBottomBar() {
  const setOpen = useUiStore((s) => s.setMobileNav)
  const tabs = NAV_ITEMS.filter((i) => MOBILE_TABS.includes(i.to))
  return (
    <nav
      aria-label="Quick navigation"
      className="glass fixed inset-x-0 bottom-0 z-30 flex border-t border-border pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      {tabs.map((item) => {
        const Icon = item.icon
        return (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              cn('relative flex h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[10px] font-medium', isActive ? 'text-accent' : 'text-fg-subtle')
            }
          >
            {({ isActive }) => (
              <>
                {isActive && <motion.span layoutId="bottom-active" className="absolute top-0 h-0.5 w-8 rounded-full bg-accent" />}
                <Icon className="size-5" />
                {item.label}
              </>
            )}
          </NavLink>
        )
      })}
      <button type="button" onClick={() => setOpen(true)} className="flex h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[10px] font-medium text-fg-subtle">
        <MoreHorizontal className="size-5" />
        More
      </button>
    </nav>
  )
}
