import { describe, expect, it } from 'vitest'
import { citeRefFromHref, linkifyCitations, sourceTarget } from './citations'

const sources = [{ ref: 1 }, { ref: 2 }]

describe('citations', () => {
  it('turns [n] markers into cite links', () => {
    expect(linkifyCitations('See [1] and [2].', sources)).toBe('See [1](#cite-1) and [2](#cite-2).')
  })
  it('expands grouped refs and adjacent refs', () => {
    expect(linkifyCitations('Both [1, 2] [1][2]', sources)).toBe('Both [1](#cite-1)[2](#cite-2) [1](#cite-1)[2](#cite-2)')
  })
  it('leaves unknown refs, markdown links and code alone', () => {
    expect(linkifyCitations('[3] [1](http://x) `arr[1]`', sources)).toBe('[3] [1](http://x) `arr[1]`')
  })
  it('parses cite hrefs', () => {
    expect(citeRefFromHref('#cite-12')).toBe(12)
    expect(citeRefFromHref('https://x')).toBeNull()
  })
  it('maps sources to in-app targets', () => {
    const base = { ref: 1, title: '', snippet: '', score: 1, entityId: 'e1' }
    expect(sourceTarget({ ...base, sourceType: 'prospect' })).toEqual({ kind: 'route', to: '/prospects/e1' })
    expect(sourceTarget({ ...base, sourceType: 'doc' })).toEqual({ kind: 'route', to: '/knowledge/e1' })
    expect(sourceTarget({ ...base, sourceType: 'task' })).toEqual({ kind: 'task', id: 'e1' })
    expect(sourceTarget({ ...base, sourceType: 'activity', metadata: { prospectId: 'p9' } })).toEqual({ kind: 'route', to: '/prospects/p9' })
    expect(sourceTarget({ ...base, sourceType: 'activity' })).toBeNull()
  })
})
