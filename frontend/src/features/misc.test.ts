import { describe, expect, it } from 'vitest'
import { groupFollowUps } from '@/features/follow-ups/follow-ups-page'
import { nextWeekDate, rescheduleDate } from '@/features/follow-ups/follow-up-row'
import { validateUpload } from '@/features/knowledge/upload-dropzone'
import { scoreMaxima } from '@/features/knowledge/retrieval-playground'
import { isSafeRedirect } from '@/lib/utils'
import { toolInvalidations, toolLabel } from '@/lib/tools'
import type { FollowUp, RetrievedChunk } from '@/types'

const NOW = new Date(2026, 11, 16, 12, 0, 0)
const fu = (id: string, dueAt: Date, done = false): FollowUp => ({ id, prospectId: 'p', prospectName: 'P', title: id, channel: 'email', dueAt: dueAt.toISOString(), done, completedAt: done ? dueAt.toISOString() : null, createdAt: '' })

describe('follow-ups', () => {
  it('groups into overdue / today / upcoming / done', () => {
    const g = groupFollowUps(
      [fu('late', new Date(2026, 11, 14, 9)), fu('earlier-today', new Date(2026, 11, 16, 9)), fu('today', new Date(2026, 11, 16, 17)), fu('soon', new Date(2026, 11, 18, 9)), fu('finished', new Date(2026, 11, 10), true)],
      NOW,
    )
    // A follow-up whose time has passed is overdue, even earlier today (as on the dashboard, in
    // notifications and in the row's own red icon); "Today" holds what is still ahead today.
    expect(g.overdue.map((f) => f.id)).toEqual(['late', 'earlier-today'])
    expect(g.today.map((f) => f.id)).toEqual(['today'])
    expect(g.upcoming.map((f) => f.id)).toEqual(['soon'])
    expect(g.done.map((f) => f.id)).toEqual(['finished'])
  })

  it('reschedules relative to now when overdue, keeping the time of day', () => {
    const d = new Date(rescheduleDate(new Date(2026, 11, 10, 15, 30).toISOString(), 1, NOW))
    expect([d.getDate(), d.getHours(), d.getMinutes()]).toEqual([17, 15, 30])
    const n = new Date(nextWeekDate(new Date(2026, 11, 16, 9).toISOString(), NOW))
    expect(n.getDay()).toBe(1)
    expect(n.getTime()).toBeGreaterThan(NOW.getTime())
  })

  it('keeps a midnight follow-up at midnight when pushed to next week', () => {
    const n = new Date(nextWeekDate(new Date(2026, 11, 17, 0, 0).toISOString(), NOW))
    expect([n.getDay(), n.getDate(), n.getHours(), n.getMinutes()]).toEqual([1, 21, 0, 0])
    const m = new Date(nextWeekDate(new Date(2026, 11, 17, 14, 45).toISOString(), NOW))
    expect([m.getDate(), m.getHours(), m.getMinutes()]).toEqual([21, 14, 45])
  })
})

describe('knowledge helpers', () => {
  it('validates uploads by extension and size', () => {
    expect(validateUpload({ name: 'notes.md', size: 100 })).toBeNull()
    expect(validateUpload({ name: 'deck.pdf', size: 100 })).toMatch(/only/)
    expect(validateUpload({ name: 'big.txt', size: 3 * 1024 * 1024 })).toMatch(/2 MB/)
  })
  it('computes per-metric score maxima for comparable bars', () => {
    const r = (scores: RetrievedChunk['scores']) => ({ scores }) as RetrievedChunk
    expect(scoreMaxima([r({ bm25: 4, dense: 0.5 }), r({ bm25: 9, rrf: 0.03 })])).toEqual({ bm25: 9, dense: 0.5, rrf: 0.03, rerank: 0 })
  })
})

describe('misc', () => {
  it('only allows same-origin relative redirects', () => {
    expect(isSafeRedirect('/prospects/1?x=1')).toBe(true)
    expect(isSafeRedirect('//evil.com')).toBe(false)
    expect(isSafeRedirect('https://evil.com')).toBe(false)
    expect(isSafeRedirect(null)).toBe(false)
  })
  it('maps tool names to friendly labels and cache scopes', () => {
    expect(toolLabel('create_task', 'ok')).toBe('Created a task')
    expect(toolInvalidations('create_task')).toContain('tasks')
    expect(toolLabel('some_new_tool', 'pending')).toMatch(/some new tool/i)
  })
})
