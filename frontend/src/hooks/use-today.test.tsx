import { act, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RecurrencePicker } from '@/features/tasks/recurrence-picker'
import { renderWithProviders } from '@/test/utils'
import { useToday } from './use-today'

describe('useToday (round 8)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    vi.setSystemTime(new Date(2026, 11, 16, 23, 59, 50))
  })
  afterEach(() => vi.useRealTimers())

  it('rolls over at local midnight and re-checks when the tab is shown again', () => {
    const { result } = renderHook(() => useToday())
    expect(result.current).toBe('2026-12-16')
    act(() => vi.advanceTimersByTime(15_000))
    expect(result.current).toBe('2026-12-17')
    // A laptop asleep for two days: the timer has not fired, but focusing the tab catches up.
    vi.setSystemTime(new Date(2026, 11, 19, 8, 0))
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(result.current).toBe('2026-12-19')
  })

  it('moves the recurrence preview of an undated task to the new day after midnight', () => {
    renderWithProviders(<RecurrencePicker value={{ freq: 'daily', interval: 1 }} dueDate={null} onChange={() => {}} />)
    expect(screen.getByText(/Upcoming: Dec 16, Dec 17/)).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(15_000))
    expect(screen.getByText(/Upcoming: Dec 17, Dec 18/)).toBeInTheDocument()
  })
})
