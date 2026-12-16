import { describe, expect, it } from 'vitest'
import { applyFilters, currentFilters, hasFilters, sameFilters } from './saved-views'

describe('saved views', () => {
  it('reads only the keys a scope owns', () => {
    const p = new URLSearchParams('priority=urgent&due=week&view=list&task=t1&junk=1')
    expect(currentFilters('tasks', p)).toEqual({ priority: 'urgent', due: 'week', view: 'list' })
    expect(currentFilters('prospects', new URLSearchParams('source=upwork&stage=lead'))).toEqual({ source: 'upwork' })
  })

  it('compares filters ignoring layout and order', () => {
    expect(sameFilters({ due: 'week', priority: 'urgent', view: 'list' }, { priority: 'urgent', due: 'week' })).toBe(true)
    expect(sameFilters({ priority: 'urgent' }, { priority: 'urgent', tag: 'sales' })).toBe(false)
    expect(hasFilters({ view: 'list' })).toBe(false)
    expect(hasFilters({ tag: 'sales' })).toBe(true)
  })

  it('applies a view, replacing filters but keeping the layout and unrelated params', () => {
    const p = new URLSearchParams('q=acme&priority=low&view=list&task=t1')
    expect(applyFilters('tasks', p, { tag: 'sales' }).toString()).toBe('view=list&task=t1&tag=sales')
    expect(applyFilters('tasks', p, { recurring: 'true', view: 'board' }).toString()).toBe('task=t1&recurring=true&view=board')
  })
})
