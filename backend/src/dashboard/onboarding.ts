/** Getting-started checklist for new accounts, derived from what already exists (pure, unit-tested). */

export type OnboardingStepId = 'profile' | 'prospect' | 'project' | 'task' | 'time' | 'invoice' | 'knowledge' | 'goal' | 'copilot';

export interface OnboardingStep {
  id: OnboardingStepId;
  title: string;
  description: string;
  done: boolean;
  /** Where the step is done in the app. */
  href: string;
}

export interface OnboardingView {
  steps: OnboardingStep[];
  completed: number;
  total: number;
  /** 0-100. */
  progress: number;
  allDone: boolean;
  dismissed: boolean;
}

export interface OnboardingCounts {
  prospects: number;
  projects: number;
  tasks: number;
  timeEntries: number;
  invoices: number;
  knowledgeDocs: number;
  conversations: number;
}

export interface OnboardingUser {
  hourlyRate: number;
  businessName: string | null;
  paymentInstructions: string | null;
  monthlyIncomeGoal: number | null;
  onboardingDismissedAt: string | null;
}

/** The rate new accounts start with: changing it (or adding business details) completes the profile step. */
export const DEFAULT_HOURLY_RATE = 50;

export function buildOnboarding(user: OnboardingUser, counts: OnboardingCounts, aiEnabled: boolean): OnboardingView {
  const profileDone = Boolean(user.businessName?.trim() || user.paymentInstructions?.trim()) || Number(user.hourlyRate) !== DEFAULT_HOURLY_RATE;
  const steps: OnboardingStep[] = [
    { id: 'profile', title: 'Set your rate and business details', description: 'Your hourly rate drives earnings; business details print on invoices.', done: profileDone, href: '/settings' },
    { id: 'prospect', title: 'Add your first prospect', description: 'Track a lead from first contact to won, with follow-ups and notes.', done: counts.prospects > 0, href: '/prospects' },
    { id: 'project', title: 'Create a project', description: 'Group tasks and time for a client, with a budget and a rate.', done: counts.projects > 0, href: '/projects' },
    { id: 'task', title: 'Plan a task', description: 'Try quick-add: “Send proposal !high @friday #sales”.', done: counts.tasks > 0, href: '/tasks' },
    { id: 'time', title: 'Track some time', description: 'Start a timer on a task or log hours you already worked.', done: counts.timeEntries > 0, href: '/time' },
    { id: 'invoice', title: 'Send your first invoice', description: 'Turn unbilled time into a numbered invoice in two clicks.', done: counts.invoices > 0, href: '/invoices' },
    { id: 'knowledge', title: 'Add a document to your knowledge base', description: 'Rate cards, past proposals and notes ground the copilot’s answers.', done: counts.knowledgeDocs > 0, href: '/knowledge' },
    { id: 'goal', title: 'Set a monthly income goal', description: 'See every day whether you are on pace, from paid invoices and deals closing.', done: Boolean(user.monthlyIncomeGoal), href: '/settings#goal' },
  ];
  if (aiEnabled) {
    steps.push({ id: 'copilot', title: 'Ask the copilot something', description: 'For example “What should I focus on today?”.', done: counts.conversations > 0, href: '/copilot' });
  }
  const completed = steps.filter((s) => s.done).length;
  return {
    steps,
    completed,
    total: steps.length,
    progress: Math.round((completed / steps.length) * 100),
    allDone: completed === steps.length,
    dismissed: Boolean(user.onboardingDismissedAt),
  };
}
