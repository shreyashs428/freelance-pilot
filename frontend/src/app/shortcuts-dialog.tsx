import { Dialog, Kbd } from '@/components/ui'
import { useAiEnabled } from '@/features/ai/hooks'
import { useUiStore } from '@/stores/ui'
import { SHORTCUT_GROUPS } from './shortcuts'

export function ShortcutsDialog() {
  const open = useUiStore((s) => s.shortcutsOpen)
  const setOpen = useUiStore((s) => s.setShortcuts)
  const ai = useAiEnabled()
  return (
    <Dialog open={open} onClose={() => setOpen(false)} title="Keyboard shortcuts" description="Move faster without leaving the keyboard." size="lg">
      <div className="grid gap-6 p-5 sm:grid-cols-2">
        {SHORTCUT_GROUPS.map((g) => (
          <section key={g.title}>
            <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">{g.title}</h3>
            <ul className="space-y-1">
              {g.items
                .filter((i) => !i.ai || ai)
                .map((i) => (
                  <li key={i.label} className="flex items-center justify-between gap-3 rounded-md px-1 py-1 text-[13px]">
                    <span className="text-fg-muted">{i.label}</span>
                    <span className="flex shrink-0 items-center gap-1">
                      {i.keys.map((k, idx) => (
                        <Kbd key={idx}>{k}</Kbd>
                      ))}
                    </span>
                  </li>
                ))}
            </ul>
          </section>
        ))}
      </div>
    </Dialog>
  )
}
