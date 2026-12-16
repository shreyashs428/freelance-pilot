// Round 12: a card dropped on a board must not jump back to its old column while the parent's
// optimistic update (applied a tick later through the query cache) is on its way.
import { act, render, screen, waitFor, within } from '@testing-library/react'
import { MotionConfig } from 'motion/react'
import { describe, expect, it, vi } from 'vitest'
import type { DndContextProps } from '@dnd-kit/core'
import { Kanban } from './kanban'

let handlers: DndContextProps | null = null
vi.mock('@dnd-kit/core', async (importOriginal) => {
  const real = await importOriginal<typeof import('@dnd-kit/core')>()
  return {
    ...real,
    DndContext: (props: DndContextProps) => {
      handlers = props
      return <real.DndContext {...props} />
    },
  }
})

type Card = { id: string; col: 'todo' | 'done' }
const columns = [
  { id: 'todo' as const, title: 'To do', dot: '' },
  { id: 'done' as const, title: 'Done', dot: '' },
]

function board(items: Card[], onMove = vi.fn()) {
  return (
    <MotionConfig reducedMotion="always">
      <Kanban<Card, Card['col']>
        ariaLabel="Board"
        columns={columns}
        items={items}
        getColumn={(c) => c.col}
        getItemLabel={(c) => c.id}
        renderCard={(c) => <span>{c.id}</span>}
        onMove={onMove}
      />
    </MotionConfig>
  )
}

const column = (title: string) => screen.getByRole('region', { name: 'Board' }).querySelector(`section[aria-label^="${title} column"]`) as HTMLElement

function drop(id: string, to: string) {
  const active = {
    id,
    data: { current: undefined },
    rect: { current: { initial: null, translated: null } },
  }
  const over = {
    id: to,
    rect: { width: 0, height: 0, top: 0, left: 0, bottom: 0, right: 0 },
    data: { current: undefined },
    disabled: false,
  }
  act(() => {
    handlers!.onDragStart!({ active } as never)
    handlers!.onDragOver!({ active, over } as never)
  })
  act(() => handlers!.onDragEnd!({ active, over } as never))
}

describe('board drop', () => {
  it('keeps the card in the column it was dropped in until the new items arrive', async () => {
    const items: Card[] = [
      { id: 'a', col: 'todo' },
      { id: 'b', col: 'done' },
    ]
    const onMove = vi.fn()
    const { rerender } = render(board(items, onMove))
    drop('a', 'done')
    expect(onMove).toHaveBeenCalledTimes(1)
    // The parent has not re-rendered with its optimistic data yet: the card must already be in Done.
    expect(within(column('Done')).getByText('a')).toBeInTheDocument()
    await waitFor(() => expect(within(column('To do')).queryByText('a')).not.toBeInTheDocument())
    expect(within(column('Done')).getByText('a')).toBeInTheDocument()
    // The optimistic items arrive: they take over.
    rerender(
      board(
        [
          { id: 'a', col: 'done' },
          { id: 'b', col: 'done' },
        ],
        onMove,
      ),
    )
    expect(within(column('Done')).getByText('a')).toBeInTheDocument()
    // A rollback (the save failed) shows the old column again.
    rerender(board(items, onMove))
    expect(within(column('To do')).getByText('a')).toBeInTheDocument()
  })

  it('falls back to the items it was given if they never change', () => {
    vi.useFakeTimers()
    try {
      const items: Card[] = [{ id: 'a', col: 'todo' }]
      render(board(items))
      drop('a', 'done')
      expect(within(column('Done')).getByText('a')).toBeInTheDocument()
      act(() => vi.advanceTimersByTime(2500))
      expect(within(column('To do')).getByText('a')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })
})
