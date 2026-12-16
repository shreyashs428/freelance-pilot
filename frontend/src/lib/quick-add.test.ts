import { describe, expect, it } from 'vitest'
import { parseQuickAdd, parseWhen } from './quick-add'

// Wednesday 2026-12-16, 10:00 local
const NOW = new Date(2026, 11, 16, 10, 0, 0)

describe('parseQuickAdd', () => {
  it('parses the spec example', () => {
    expect(parseQuickAdd('Send invoice !high @tomorrow #billing', NOW)).toEqual({ title: 'Send invoice', priority: 'high', dueDate: '2026-12-17', tags: ['billing'] })
  })

  it('returns plain titles untouched', () => {
    expect(parseQuickAdd('Call Maya about the SOW', NOW)).toEqual({ title: 'Call Maya about the SOW', tags: [] })
  })

  it('supports priority aliases and bang shorthands', () => {
    expect(parseQuickAdd('a !p1', NOW).priority).toBe('urgent')
    expect(parseQuickAdd('a !m', NOW).priority).toBe('medium')
    expect(parseQuickAdd('a !!', NOW).priority).toBe('high')
    expect(parseQuickAdd('a !!!', NOW).priority).toBe('urgent')
  })

  it('lowercases and de-duplicates tags', () => {
    expect(parseQuickAdd('Fix bug #Dev #dev #ui', NOW).tags).toEqual(['dev', 'ui'])
  })

  it('keeps unknown tokens in the title', () => {
    const r = parseQuickAdd('Email bob@acme.com !notapriority @someday', NOW)
    expect(r.title).toBe('Email bob@acme.com !notapriority @someday')
    expect(r.priority).toBeUndefined()
    expect(r.dueDate).toBeUndefined()
  })
})

describe('parseWhen', () => {
  it('resolves relative keywords', () => {
    expect(parseWhen('today', NOW)).toBe('2026-12-16')
    expect(parseWhen('tmr', NOW)).toBe('2026-12-17')
    expect(parseWhen('in3d', NOW)).toBe('2026-12-19')
    expect(parseWhen('2w', NOW)).toBe('2026-12-30')
  })
  it('resolves weekdays to the next occurrence (never today)', () => {
    expect(parseWhen('fri', NOW)).toBe('2026-12-18')
    expect(parseWhen('wednesday', NOW)).toBe('2026-12-23')
  })
  it('accepts valid ISO dates and rejects invalid ones', () => {
    expect(parseWhen('2027-01-05', NOW)).toBe('2027-01-05')
    expect(parseWhen('2027-02-31', NOW)).toBeNull()
    expect(parseWhen('blah', NOW)).toBeNull()
  })
})
