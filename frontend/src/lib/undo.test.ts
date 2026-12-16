import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deferDelete, flushPendingDeletes, pendingDeleteCount, useHiddenStore, withoutHidden } from './undo'

const hidden = () => useHiddenStore.getState().hidden.task

describe('deferred deletes', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    flushPendingDeletes()
    vi.useRealTimers()
  })

  it('hides rows at once and commits after the undo window', async () => {
    const commit = vi.fn().mockResolvedValue(undefined)
    const onCommitted = vi.fn()
    deferDelete({ kind: 'task', ids: ['a', 'b'], commit, onCommitted, delayMs: 1000 })
    expect(hidden()).toEqual(['a', 'b'])
    expect(withoutHidden([{ id: 'a' }, { id: 'c' }], hidden())).toEqual([{ id: 'c' }])
    expect(commit).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1000)
    expect(commit).toHaveBeenCalledWith(['a', 'b'], { keepalive: false })
    expect(onCommitted).toHaveBeenCalled()
    expect(hidden()).toEqual([])
    expect(pendingDeleteCount()).toBe(0)
  })

  it('undo cancels the delete and shows the rows again', async () => {
    const commit = vi.fn().mockResolvedValue(undefined)
    const h = deferDelete({ kind: 'task', ids: ['x'], commit, delayMs: 1000 })
    expect(h.undo()).toBe(true)
    expect(hidden()).toEqual([])
    await vi.advanceTimersByTimeAsync(2000)
    expect(commit).not.toHaveBeenCalled()
    expect(h.undo()).toBe(false)
  })

  it('flushes with keepalive on page exit and reports failures', async () => {
    const commit = vi.fn().mockRejectedValue(new Error('409'))
    const onFailed = vi.fn()
    const h = deferDelete({ kind: 'task', ids: ['y'], commit, onFailed })
    window.dispatchEvent(new Event('pagehide'))
    expect(commit).toHaveBeenCalledWith(['y'], { keepalive: true })
    await vi.runAllTimersAsync()
    expect(onFailed).toHaveBeenCalled()
    expect(hidden()).toEqual([])
    expect(h.undo()).toBe(false)
  })
})
