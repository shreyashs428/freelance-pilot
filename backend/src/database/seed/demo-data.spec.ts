import { buildDemoData } from './demo-data';
import { PROSPECT_STAGES } from '../../common/enums';

describe('demo data', () => {
  const now = new Date('2026-12-16T10:00:00Z');
  const d = buildDemoData('user-1', 'Europe/Paris', now);

  it('is rich and owned by the user', () => {
    expect(d.prospects.length).toBeGreaterThanOrEqual(12);
    expect(d.activities.length).toBeGreaterThanOrEqual(25);
    expect(d.followUps.length).toBeGreaterThanOrEqual(8);
    expect(d.projects.length).toBe(4);
    expect(d.tasks.length).toBeGreaterThanOrEqual(35);
    expect(d.timeEntries.length).toBeGreaterThanOrEqual(20);
    expect(d.docs.length).toBe(8);
    const all = [...d.prospects, ...d.activities, ...d.followUps, ...d.projects, ...d.tasks, ...d.timeEntries, ...d.docs] as { userId: string }[];
    expect(all.every((r) => r.userId === 'user-1')).toBe(true);
  });

  it('covers every stage and the last 6 months of wins', () => {
    const stages = new Set(d.prospects.map((p) => p.stage));
    for (const s of PROSPECT_STAGES) expect(stages.has(s)).toBe(true);
    const months = new Set(d.prospects.filter((p) => p.stage === 'won' && p.wonAt).map((p) => p.wonAt!.slice(0, 7)));
    expect(months.size).toBeGreaterThanOrEqual(6);
  });

  it('has consistent references', () => {
    const prospectIds = new Set(d.prospects.map((p) => p.id));
    const projectIds = new Set(d.projects.map((p) => p.id));
    const taskIds = new Set(d.tasks.map((t) => t.id));
    expect(d.activities.every((a) => prospectIds.has(a.prospectId))).toBe(true);
    expect(d.followUps.every((f) => prospectIds.has(f.prospectId))).toBe(true);
    expect(d.tasks.every((t) => (!t.projectId || projectIds.has(t.projectId)) && (!t.parentId || taskIds.has(t.parentId)))).toBe(true);
    expect(d.timeEntries.every((e) => e.endedAt && e.startedAt && e.endedAt > e.startedAt)).toBe(true);
    expect(d.docs.every((doc) => (doc.content ?? '').split(/\s+/).length > 150)).toBe(true);
  });
});
