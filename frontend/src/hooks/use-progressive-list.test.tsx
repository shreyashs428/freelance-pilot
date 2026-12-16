import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ShowMore } from '@/components/show-more'
import { progressiveCount, useProgressiveList } from './use-progressive-list'

const items = Array.from({ length: 120 }, (_, i) => i)

describe('useProgressiveList', () => {
  it('computes counts safely', () => {
    expect(progressiveCount(120, 50, 1)).toBe(50)
    expect(progressiveCount(120, 50, 3)).toBe(120)
    expect(progressiveCount(10, 0, 0)).toBe(1)
  })

  it('pages through and resets when the key changes', () => {
    const { result, rerender } = renderHook(({ k }) => useProgressiveList(items, { pageSize: 50, resetKey: k }), { initialProps: { k: 'a' } })
    expect(result.current.visible).toHaveLength(50)
    expect(result.current.remaining).toBe(70)
    act(() => result.current.showMore())
    expect(result.current.visible).toHaveLength(100)
    act(() => result.current.showAll())
    expect(result.current.hasMore).toBe(false)
    rerender({ k: 'b' })
    expect(result.current.visible).toHaveLength(50)
  })

  it('renders a ShowMore footer that disappears when everything is shown', () => {
    function Harness() {
      const list = useProgressiveList(items, { pageSize: 50 })
      return (
        <>
          <ul>{list.visible.map((i) => <li key={i}>{i}</li>)}</ul>
          <ShowMore list={list} noun="rows" />
        </>
      )
    }
    render(<Harness />)
    expect(screen.getByText(/showing 50 of 120 rows/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /show all/i }))
    expect(screen.getAllByRole('listitem')).toHaveLength(120)
    expect(screen.queryByRole('button', { name: /show .* more/i })).not.toBeInTheDocument()
  })
})
