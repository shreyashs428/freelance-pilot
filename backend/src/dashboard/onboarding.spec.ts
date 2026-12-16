import { buildOnboarding, type OnboardingCounts } from './onboarding';

const none: OnboardingCounts = { prospects: 0, projects: 0, tasks: 0, timeEntries: 0, invoices: 0, knowledgeDocs: 0, conversations: 0 };
const fresh = { hourlyRate: 50, businessName: null, paymentInstructions: null, monthlyIncomeGoal: null, onboardingDismissedAt: null };

describe('buildOnboarding', () => {
  it('starts with nothing done for a new account and hides the copilot step without AI', () => {
    const v = buildOnboarding(fresh, none, false);
    expect(v.steps.map((s) => s.id)).toEqual(['profile', 'prospect', 'project', 'task', 'time', 'invoice', 'knowledge', 'goal']);
    expect(v).toMatchObject({ completed: 0, total: 8, progress: 0, allDone: false, dismissed: false });
  });

  it('derives every step from existing data', () => {
    const v = buildOnboarding(
      { ...fresh, hourlyRate: 85, monthlyIncomeGoal: 8000 },
      { prospects: 2, projects: 1, tasks: 4, timeEntries: 1, invoices: 0, knowledgeDocs: 0, conversations: 1 },
      true,
    );
    const done = Object.fromEntries(v.steps.map((s) => [s.id, s.done]));
    expect(done).toEqual({ profile: true, prospect: true, project: true, task: true, time: true, invoice: false, knowledge: false, goal: true, copilot: true });
    expect(v).toMatchObject({ completed: 7, total: 9, progress: 78 });
  });

  it('counts business details as a completed profile even at the default rate, and reports dismissal', () => {
    const v = buildOnboarding({ ...fresh, businessName: 'Rivera Studio', onboardingDismissedAt: '2026-12-01T00:00:00.000Z' }, none, false);
    expect(v.steps[0].done).toBe(true);
    expect(v.dismissed).toBe(true);
  });
});
