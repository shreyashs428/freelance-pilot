import { MOD_LABEL } from '@/hooks/use-hotkeys'

export const SHORTCUT_GROUPS: { title: string; items: { keys: string[]; label: string; ai?: boolean }[] }[] = [
  {
    title: 'General',
    items: [
      { keys: [MOD_LABEL, 'K'], label: 'Command palette & search' },
      { keys: [MOD_LABEL, 'J'], label: 'Toggle AI copilot', ai: true },
      { keys: ['?'], label: 'Show keyboard shortcuts' },
      { keys: ['Esc'], label: 'Close dialog or panel' },
    ],
  },
  {
    title: 'Navigation',
    items: [
      { keys: ['G', 'D'], label: 'Go to dashboard' },
      { keys: ['G', 'T'], label: 'Go to tasks' },
      { keys: ['G', 'A'], label: 'Go to calendar' },
      { keys: ['G', 'P'], label: 'Go to prospects' },
      { keys: ['G', 'L'], label: 'Go to pipeline insights' },
      { keys: ['G', 'F'], label: 'Go to follow-ups' },
      { keys: ['G', 'J'], label: 'Go to projects' },
      { keys: ['G', 'I'], label: 'Go to time tracking' },
      { keys: ['G', 'B'], label: 'Go to invoices' },
      { keys: ['G', 'K'], label: 'Go to knowledge base' },
      { keys: ['G', 'C'], label: 'Go to copilot', ai: true },
      { keys: ['G', 'S'], label: 'Go to settings' },
    ],
  },
  {
    title: 'Actions',
    items: [
      { keys: ['N'], label: 'New task' },
      { keys: ['⇧', 'N'], label: 'New prospect' },
      { keys: ['S'], label: 'Start / stop timer' },
      { keys: ['F'], label: 'Focus mode (on the open task)' },
      { keys: ['T'], label: 'Toggle theme' },
      { keys: ['/'], label: 'Search' },
    ],
  },
  {
    title: 'Boards',
    items: [
      { keys: ['Space'], label: 'Pick up / drop a focused card' },
      { keys: ['←', '→', '↑', '↓'], label: 'Move picked-up card' },
    ],
  },
]
