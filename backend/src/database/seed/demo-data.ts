import { randomUUID } from 'crypto';
import { STAGE_PROBABILITY, type ActivityType, type FollowUpChannel, type KnowledgeKind, type ProjectStatus, type ProspectSource, type ProspectStage, type TaskPriority, type TaskStatus } from '../../common/enums';
import { addDays, addMonths, isoWeekday, localClock, minutesBetween, startOfLocalDay } from '../../common/utils/time';
import { wordCount } from '../../common/utils/text';
import type { AgentMemory, MemoryCategory, MemorySource } from '../../ai/agent-memory.entity';
import { normalizeMemory } from '../../ai/memory-text';
import type { Activity } from '../../prospects/activity.entity';
import type { FollowUp } from '../../follow-ups/follow-up.entity';
import type { Invoice, InvoiceItem } from '../../invoices/invoice.entity';
import { computeTotals, groupTimeIntoLines, lineAmount, nextInvoiceNumber } from '../../invoices/invoice-math';
import type { KnowledgeDoc } from '../../knowledge/knowledge-doc.entity';
import type { Project } from '../../projects/project.entity';
import type { Prospect } from '../../prospects/prospect.entity';
import { normalizeRecurrence, type RecurrenceInput } from '../../tasks/recurrence';
import type { Task } from '../../tasks/task.entity';
import type { SavedView } from '../../views/saved-view.entity';
import type { ViewScope } from '../../views/views.dto';
import type { TimeEntry } from '../../time-entries/time-entry.entity';
import * as DOCS from './demo-docs';

export interface DemoData {
  prospects: Partial<Prospect>[];
  activities: Partial<Activity>[];
  followUps: Partial<FollowUp>[];
  projects: Partial<Project>[];
  tasks: Partial<Task>[];
  subtasks: Partial<Task>[];
  timeEntries: Partial<TimeEntry>[];
  docs: Partial<KnowledgeDoc>[];
  invoices: Partial<Invoice>[];
  invoiceItems: Partial<InvoiceItem>[];
  memories: Partial<AgentMemory>[];
  views: Partial<SavedView>[];
}

/** Billing profile of the demo user (printed on invoices). */
export const DEMO_BILLING = {
  businessName: 'Rivera Digital Studio',
  businessAddress: '221 Market Street, Suite 400\nSan Francisco, CA 94105\nUnited States',
  taxId: null,
  paymentInstructions: 'Bank transfer to Rivera Digital Studio (account details on request), or pay by card using the link in the invoice email. Please quote the invoice number.',
  defaultTaxRate: 0,
  paymentTermsDays: 14,
  monthlyIncomeGoal: 12000 as number | null,
  onboardingDismissedAt: null as string | null,
};

export const DEMO_EMAIL = 'demo@freelancepilot.app';
export const DEMO_NAME = 'Alex Rivera';

interface ProspectSpec {
  key: string;
  name: string;
  company: string;
  email: string;
  phone?: string;
  website?: string;
  source: ProspectSource;
  stage: ProspectStage;
  value: number;
  tags: string[];
  notes: string;
  createdDaysAgo: number;
  /** For won prospects: months ago (0 = this month). */
  wonMonthsAgo?: number;
  lostReason?: string;
  /** Round 4: expected close date, days from today (open deals). */
  closeIn?: number;
  /** Round 4: for lost deals, the stage they were lost from (stage history). */
  lostFrom?: ProspectStage;
  /** Round 4: days the deal has been in its current stage (default: 30% of its age). */
  inStageDays?: number;
}

const PROSPECTS: ProspectSpec[] = [
  { key: 'acme', closeIn: 26, name: 'Sarah Chen', company: 'Acme Analytics', email: 'sarah.chen@acme-analytics.io', phone: '+1 415 555 0142', website: 'https://acme-analytics.io', source: 'referral', stage: 'proposal', value: 18000, tags: ['saas', 'dashboard', 'priority'], createdDaysAgo: 21, notes: 'VP Product. Referred by Jonas Weber (Quanta Labs). Wants to replace slow Metabase dashboards with a custom React analytics app for ~40 internal users and 300 customer accounts. CTO Mark Liu is the technical decision maker; budget approved for Q1. Key requirement: hourly data refresh from Snowflake.' },
  { key: 'northwind', closeIn: 7, name: 'Marcus Webb', company: 'Northwind Logistics', email: 'marcus.webb@northwind-logistics.com', phone: '+1 312 555 0178', website: 'https://northwind-logistics.com', source: 'linkedin', stage: 'negotiation', value: 32000, tags: ['logistics', 'retainer', 'existing-client'], createdDaysAgo: 40, notes: 'Head of Operations. I built their route-optimisation dashboard last spring. Negotiating a 40h/month maintenance retainer at $90/h. CFO Dana Ortiz is involved in pricing; their lawyer cares about IP ownership.' },
  { key: 'bloom', closeIn: 35, name: 'Priya Patel', company: 'Bloom Wellness', email: 'priya@bloomwellness.co', website: 'https://bloomwellness.co', source: 'website', stage: 'qualified', value: 9500, tags: ['shopify', 'ecommerce', 'wellness'], createdDaysAgo: 14, notes: 'Founder. Shopify Plus store; wants subscription boxes and a quiz-based product recommender. Budget $8–10k, must launch before Valentine\'s Day.' },
  { key: 'lumen', closeIn: 60, name: 'Daniel Okafor', company: 'Lumen Fintech', email: 'daniel@lumenfintech.com', website: 'https://lumenfintech.com', source: 'cold_outreach', stage: 'contacted', value: 24000, tags: ['fintech', 'security', 'react-native'], createdDaysAgo: 10, notes: 'CTO. Came from my cold-email template (security audit offer). Needs a pentest-ready auth refactor of their React Native app: biometric login, refresh-token rotation. Raising a Series A.' },
  { key: 'fjord', closeIn: 21, name: 'Emma Larsen', company: 'Fjord Studio', email: 'emma@fjordstudio.dk', website: 'https://fjordstudio.dk', source: 'upwork', stage: 'lead', value: 6000, tags: ['agency', 'nextjs', 'migration'], createdDaysAgo: 3, notes: 'Brand agency in Copenhagen. Upwork inquiry: migrate 3 client sites from Webflow to Next.js. Fixed budget $6k may be tight for three sites.' },
  { key: 'kite', closeIn: 75, name: 'Tom Becker', company: 'Kite Robotics', email: 'tom.becker@kiterobotics.de', source: 'linkedin', stage: 'lead', value: 15000, tags: ['iot', 'hardware', 'dashboard'], createdDaysAgo: 6, notes: 'Met at the Berlin IoT meetup. Fleet telemetry dashboard for warehouse robots. Busy until after CES.' },
  { key: 'brightpath', closeIn: -3, name: 'Noah Fischer', company: 'Brightpath Education', email: 'noah.fischer@brightpath.edu', source: 'referral', stage: 'proposal', value: 11000, tags: ['edtech', 'lti', 'ferpa'], createdDaysAgo: 25, notes: 'Director of Learning Technology. Canvas LTI 1.3 integration for course analytics. Proposal needs board approval; FERPA compliance questions answered.' },
  { key: 'copperline', closeIn: 30, name: 'Ava Thompson', company: 'Copperline Media', email: 'ava@copperline.fm', source: 'upwork', stage: 'qualified', value: 7200, tags: ['media', 'supabase', 'analytics'], createdDaysAgo: 9, notes: 'Runs a podcast network. Wants a listener analytics portal on top of their existing Supabase project. Estimated 75–85 hours.' },
  { key: 'harbor', closeIn: 10, name: 'Ben Carter', company: 'Harbor Health', email: 'ben.carter@harborhealth.org', phone: '+1 617 555 0110', source: 'website', stage: 'negotiation', value: 21000, tags: ['healthcare', 'hipaa', 'forms'], createdDaysAgo: 30, notes: 'Product lead. HIPAA-compliant patient intake forms. Requires a BAA; I sent redlines (liability cap = fees paid, 30-day breach notification). They may start with a 2-week paid discovery.' },
  { key: 'atlas', name: 'Lucia Romero', company: 'Atlas Legal', email: 'lucia.romero@atlaslegal.com', source: 'cold_outreach', stage: 'lost', value: 14000, tags: ['legal', 'document-automation'], createdDaysAgo: 50, lostReason: 'Chose to hire an in-house developer', lostFrom: 'proposal', notes: 'Operations manager. Document automation for contract templates. Lost to an in-house hire; open to overflow work in Q2.' },
  { key: 'greenleaf', name: 'Olivia Martin', company: 'Greenleaf Grocers', email: 'olivia@greenleafgrocers.com', phone: '+1 503 555 0199', source: 'referral', stage: 'won', value: 12000, tags: ['ecommerce', 'retail', 'stripe'], createdDaysAgo: 45, wonMonthsAgo: 0, notes: 'Owner of a 4-store grocery chain. Online ordering with delivery slots. Weekly demos on Thursdays.' },
  { key: 'tidewater', name: "Liam O'Brien", company: 'Tidewater Marine', email: 'liam.obrien@tidewatermarine.com', source: 'linkedin', stage: 'won', value: 13500, tags: ['maritime', 'maps', 'dashboard'], createdDaysAgo: 70, wonMonthsAgo: 1, notes: 'Operations director. Fleet portal with live vessel positions (AIS), maintenance logs and voyage timelines. Hourly rate $100 agreed.' },
  { key: 'sakura', name: 'Hiro Tanaka', company: 'Sakura Travel', email: 'hiro@sakuratravel.jp', source: 'fiverr', stage: 'won', value: 8500, tags: ['travel', 'widget'], createdDaysAgo: 110, wonMonthsAgo: 2, notes: 'Booking widget for tour packages. Delivered; interested in a phase 2 with multi-currency checkout.' },
  { key: 'summit', name: 'Ethan Brooks', company: 'Summit Outdoor', email: 'ethan@summitoutdoor.com', source: 'website', stage: 'won', value: 7600, tags: ['ecommerce', 'shopify'], createdDaysAgo: 100, wonMonthsAgo: 2, notes: 'Shopify theme rebuild for an outdoor gear shop.' },
  { key: 'maison', name: 'Chloe Dubois', company: 'Maison Atelier', email: 'chloe@maisonatelier.fr', source: 'referral', stage: 'won', value: 9200, tags: ['fashion', 'nextjs'], createdDaysAgo: 130, wonMonthsAgo: 3, notes: 'Lookbook site and appointment booking for a fashion atelier.' },
  { key: 'quanta', name: 'Jonas Weber', company: 'Quanta Labs', email: 'jonas@quantalabs.ai', source: 'referral', stage: 'won', value: 15800, tags: ['data', 'pipeline'], createdDaysAgo: 160, wonMonthsAgo: 4, notes: 'Data pipeline and internal metrics dashboard. Happy client; referred Acme Analytics.' },
  { key: 'vela', name: 'Mia Rossi', company: 'Vela Coffee', email: 'mia@velacoffee.com', source: 'other', stage: 'won', value: 6400, tags: ['mobile', 'loyalty'], createdDaysAgo: 190, wonMonthsAgo: 5, notes: 'Loyalty program web app for a coffee roaster with 3 cafés.' },
  { key: 'pinecrest', name: 'Grace Kim', company: 'Pinecrest Dental', email: 'grace@pinecrestdental.com', source: 'website', stage: 'won', value: 4800, tags: ['healthcare', 'website'], createdDaysAgo: 185, wonMonthsAgo: 5, notes: 'Website with online appointment requests for a dental practice.' },
  { key: 'nimbus', name: 'Zara Ahmed', company: 'Nimbus Cloud', email: 'zara@nimbuscloud.io', source: 'linkedin', stage: 'won', value: 5500, tags: ['saas', 'audit'], createdDaysAgo: 35, wonMonthsAgo: 1, notes: 'Performance audit of their Next.js marketing site and docs.' },
  { key: 'orbit', name: 'Ryan Walsh', company: 'Orbit Fitness', email: 'ryan@orbitfitness.app', source: 'upwork', stage: 'lost', value: 8800, tags: ['mobile', 'fitness'], createdDaysAgo: 75, lostFrom: 'proposal', lostReason: 'Went with a cheaper offshore agency', notes: 'Class booking app for 6 gyms. Liked the proposal but chose an agency at half the price.' },
  { key: 'meridian', name: 'Sofia Alvarez', company: 'Meridian Realty', email: 'sofia@meridianrealty.com', source: 'linkedin', stage: 'lost', value: 12500, tags: ['real-estate', 'crm'], createdDaysAgo: 95, lostFrom: 'qualified', lostReason: 'Budget cut for this quarter', notes: 'Agent CRM with listing sync. Budget was frozen in Q4; revisit in spring.' },
  // A web-form duplicate of Sarah Chen (Acme), to demonstrate duplicate detection and merging.
  { key: 'acme-web', name: 'Sarah Chen', company: 'Acme Analytics Inc.', email: 'Sarah.Chen@acme-analytics.io', source: 'website', stage: 'lead', value: 0, tags: ['web-form'], createdDaysAgo: 22, notes: 'Website contact form: "Looking for help rebuilding our internal dashboards. Could you send a couple of case studies?"' },
];

const HISTORY_STAGES: ProspectStage[] = ['lead', 'contacted', 'qualified', 'proposal', 'negotiation', 'won'];
const cap = (st: string) => st.charAt(0).toUpperCase() + st.slice(1);

type ActSpec = [prospect: string, type: ActivityType, daysAgo: number, hour: number, content: string];

const ACTIVITIES: ActSpec[] = [
  ['acme', 'call', 12, 10, 'Discovery call with Sarah; CTO Mark Liu joined. They want to replace Metabase with a custom React + D3 analytics app for ~40 internal users. Pain points: 30s+ load times, no role-based access, manual exports. Quoted my standard rate of $95/h and estimated 180–200 hours. Promised to send a fixed-price proposal with three milestones by Friday, plus a Loom walkthrough of a similar dashboard project.'],
  ['acme', 'email', 9, 16, 'Sent the proposal: M1 Discovery & design $4,500, M2 Core dashboards $9,000, M3 RBAC + exports $4,500 = $18,000 fixed. Included a 30-day bug-fix warranty and two revision rounds per milestone. Promised to answer their vendor security questionnaire within 48 hours of receiving it.'],
  ['acme', 'proposal', 9, 16, 'Proposal "Acme Analytics dashboard rebuild" sent — $18,000 fixed price, 10 weeks, start in January.'],
  ['acme', 'email', 7, 11, 'Returned the security questionnaire: full-disk encryption, hardware-key MFA on all accounts, secrets in 1Password, no client data on personal devices. Sarah confirmed receipt.'],
  ['acme', 'meeting', 5, 14, 'Proposal review with Sarah and Mark. They asked to move Okta SSO into milestone 2 and to start on 12 January. I agreed to SSO in M2 on condition they provide a staging Okta tenant. Promised a revised SOW with the Okta change and a Gantt chart by next Tuesday. Mark\'s main concern: hourly data refresh from Snowflake.'],
  ['acme', 'note', 2, 9, 'Sarah mentioned procurement needs a W-9 and a certificate of insurance (professional liability) before they can sign. Budget is approved; procurement takes about a week.'],
  ['northwind', 'call', 18, 15, 'Marcus wants a monthly retainer for the route-optimisation dashboard: 40h/month at $90/h ($3,600/month), 6-month minimum. I offered 10% off for a 12-month commitment; they asked for 15%. Said I would consider 12% if paid quarterly upfront.'],
  ['northwind', 'email', 14, 10, 'Sent retainer agreement draft v2: 12% discount with quarterly prepayment, SLA of one business day (critical bugs acknowledged within 4 hours), monthly hours report.'],
  ['northwind', 'meeting', 6, 13, 'Negotiation call with Marcus and CFO Dana Ortiz. Agreed to cap hour rollover at 10h/month. Open point: IP ownership — I keep generic reusable libraries (with a perpetual licence to Northwind), they own business logic. Dana is checking with legal. Promised to send v3 with the IP clause wording.'],
  ['bloom', 'call', 13, 11, 'Intro call with Priya: Shopify Plus store, wants subscription boxes plus a quiz-based product recommender. Budget $8–10k; hard deadline is Valentine\'s Day launch. Asked for two case studies of e-commerce work.'],
  ['bloom', 'email', 11, 17, 'Sent the Greenleaf Grocers case study and my Shopify rates ($85/h theme work, $95/h custom apps). Suggested Recharge for subscriptions instead of a custom build to save ~30 hours.'],
  ['lumen', 'email', 10, 9, 'Cold email (security audit template): pointed out their login flow stores the refresh token in AsyncStorage and offered three quick wins referencing OWASP MASVS. Daniel replied — interested, wants to talk after their Series A closes.'],
  ['lumen', 'call', 4, 16, 'Intro call with Daniel. Scope: auth refactor for the React Native app — biometric unlock, refresh-token rotation, secure storage (Keychain/Keystore), session revocation. They want it pentest-ready by March. Promised a one-page scope and timeline by the end of the week.'],
  ['fjord', 'note', 3, 12, 'Upwork inquiry from Emma: migrate three client marketing sites from Webflow to Next.js, fixed budget $6k. Probably closer to $7.5k at my rates — consider proposing two sites first.'],
  ['kite', 'note', 6, 19, 'Met Tom at the Berlin IoT meetup. Kite needs a telemetry dashboard for ~200 warehouse robots (battery, errors, utilisation). Asked me to follow up after CES in January.'],
  ['brightpath', 'meeting', 20, 15, 'Call with Noah and two instructional designers: Canvas LTI 1.3 integration that pulls course activity into an analytics view for instructors. Need SSO via Canvas and no student PII leaving their tenant.'],
  ['brightpath', 'proposal', 16, 10, 'Proposal sent: $11,000 fixed, 7 weeks. Board approval needed — next board meeting is on the 20th.'],
  ['brightpath', 'email', 12, 14, 'Answered FERPA questions: we store no student PII outside their Canvas tenant; analytics use pseudonymous IDs; data retention follows their policy (deleted 30 days after course end).'],
  ['copperline', 'call', 8, 13, 'Ava runs a network of 12 podcasts. Wants a listener analytics portal (downloads by episode, geography, retention) on top of their existing Supabase project. Estimated 75–85 hours. She needs an estimate this week to plan Q1.'],
  ['harbor', 'meeting', 15, 11, 'Meeting with Ben and their compliance officer: HIPAA-compliant patient intake forms with e-signature and EHR export. They require a Business Associate Agreement (BAA). Agreed price $21,000 pending the BAA. I said I would review their BAA template with my lawyer.'],
  ['harbor', 'email', 10, 9, 'Sent my redlines on the BAA: liability capped at fees paid; breach notification within 30 days (theirs said 60, HIPAA allows up to 60 but 30 is safer); subcontractors must sign equivalent terms.'],
  ['harbor', 'call', 3, 15, 'Ben confirmed their legal team is reviewing my BAA redlines; target signature next week. They asked if I could start with a 2-week paid discovery ($3,800, credited 50% against the build). I said yes.'],
  ['atlas', 'call', 30, 10, 'Lucia let me know they decided to hire an in-house developer for document automation. Parted on good terms; she may send overflow work in Q2.'],
  ['greenleaf', 'proposal', 40, 11, 'Proposal accepted: online ordering with delivery slots for 4 stores, $12,000 fixed, 50% upfront, go-live before the holidays.'],
  ['greenleaf', 'meeting', 18, 10, 'Kickoff with Olivia: weekly demos on Thursdays at 10:00, Stripe for payments (Apple Pay/Google Pay), substitutions approved by SMS. Pilot in the Hawthorne store first.'],
  ['greenleaf', 'email', 4, 17, 'Weekly update to Olivia: delivery-slot picker done, Stripe checkout in progress, inventory CSV sync next. Asked for the POS export format.'],
  ['tidewater', 'meeting', 33, 14, 'Kickoff with Liam: live vessel map (AIS), maintenance logs, voyage timeline, three roles (captain, ops, admin). Rate $100/h, budget $13,500.'],
  ['tidewater', 'call', 2, 11, 'Liam reported the voyage timeline shows departure times one hour off for vessels in Lisbon — timezone bug. Promised a fix in review by today.'],
  ['sakura', 'email', 50, 9, 'Delivered the booking widget. Hiro is very happy and asked about phase 2: multi-currency pricing (JPY, USD, EUR).'],
  ['quanta', 'email', 120, 15, 'Project wrap-up: pipeline and metrics dashboard handed over. Jonas offered to refer me to Acme Analytics.'],
];

type FuSpec = [prospect: string, title: string, channel: FollowUpChannel, dayOffset: number, hour: number, done?: boolean];

const FOLLOW_UPS: FuSpec[] = [
  ['acme', 'Send revised SOW (Okta SSO in M2) + Gantt chart to Sarah', 'email', 1, 10],
  ['acme', 'Send W-9 and certificate of insurance to Acme procurement', 'email', -1, 16],
  ['northwind', 'Call Marcus about the IP clause before legal review', 'call', 0, 23],
  ['bloom', 'Check whether Priya reviewed the case studies', 'email', 2, 9],
  ['lumen', 'Send one-page auth refactor scope to Daniel', 'email', -2, 12],
  ['kite', 'Ping Tom after CES about the telemetry dashboard', 'linkedin', 21, 10],
  ['brightpath', 'Ask Noah about the board decision', 'email', 4, 11],
  ['harbor', 'Confirm BAA signature date with Ben', 'call', 3, 14],
  ['copperline', 'Send estimate for the listener analytics portal', 'email', 1, 15],
  ['greenleaf', 'Send kickoff agenda to Olivia', 'email', -19, 9, true],
  ['atlas', 'Thank Lucia and ask about Q2 overflow work', 'email', -28, 10, true],
];

interface ProjectSpec {
  key: string;
  name: string;
  description: string;
  status: ProjectStatus;
  prospect: string | null;
  budget: number | null;
  hourlyRate: number | null;
  color: string;
  start: number | null;
  due: number | null;
}

const PROJECTS: ProjectSpec[] = [
  { key: 'greenleaf', name: 'Greenleaf Online Ordering', description: 'Online ordering with delivery slots for 4 grocery stores: storefront, Stripe checkout, store-manager dashboard, nightly POS inventory sync. Weekly demos on Thursdays.', status: 'active', prospect: 'greenleaf', budget: 12000, hourlyRate: null, color: '#10b981', start: -18, due: 30 },
  { key: 'tidewater', name: 'Tidewater Fleet Portal', description: 'Fleet portal: live vessel positions from AIS, maintenance logs, voyage timelines and role-based access for captains, ops and admins.', status: 'active', prospect: 'tidewater', budget: 13500, hourlyRate: 100, color: '#0ea5e9', start: -35, due: 20 },
  { key: 'sakura', name: 'Sakura Booking Widget', description: 'Embeddable booking widget for tour packages with availability calendar and Stripe payments. Delivered and accepted.', status: 'completed', prospect: 'sakura', budget: 8500, hourlyRate: null, color: '#f59e0b', start: -95, due: -50 },
  { key: 'website', name: 'Portfolio Website Refresh', description: 'Refresh my own site: new services page, three new case studies, privacy-friendly analytics.', status: 'planning', prospect: null, budget: null, hourlyRate: null, color: '#8b5cf6', start: 5, due: 40 },
];

interface TaskSpec {
  key: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  /** Days from today, or a named anchor for recurring tasks. */
  due: number | null | 'nextFriday' | 'monthStart';
  project?: string;
  prospect?: string;
  estimate?: number;
  tags?: string[];
  description?: string;
  completedDaysAgo?: number;
  subtasks?: [title: string, status: TaskStatus, estimate?: number][];
  recurrence?: RecurrenceInput;
}

const TASKS: TaskSpec[] = [
  { key: 'gl-slots', title: 'Design delivery-slot picker', status: 'done', priority: 'high', due: -9, project: 'greenleaf', estimate: 480, completedDaysAgo: 10, tags: ['ui'] },
  { key: 'gl-stripe', title: 'Stripe checkout integration', status: 'in_progress', priority: 'high', due: 2, project: 'greenleaf', estimate: 900, tags: ['payments'], description: 'Payment intents, Apple Pay / Google Pay, refunds for out-of-stock substitutions.', subtasks: [['Payment intents API', 'done', 180], ['Webhooks for refunds and disputes', 'in_progress', 240], ['Test cards & 3-D Secure flows', 'todo', 120]] },
  { key: 'gl-inventory', title: 'Store inventory sync (CSV import from POS)', status: 'todo', priority: 'medium', due: 6, project: 'greenleaf', estimate: 360, tags: ['backend'] },
  { key: 'gl-emails', title: 'Order confirmation emails', status: 'review', priority: 'medium', due: 0, project: 'greenleaf', estimate: 180 },
  { key: 'gl-admin', title: 'Admin dashboard for store managers', status: 'todo', priority: 'high', due: 12, project: 'greenleaf', estimate: 960, description: "Today's orders, picking lists, substitutions and driver assignment. Must work well on a tablet." },
  { key: 'gl-load', title: 'Load test checkout with k6', status: 'todo', priority: 'low', due: 20, project: 'greenleaf', estimate: 120 },
  { key: 'gl-demo', title: 'Prepare Thursday demo for Olivia', status: 'todo', priority: 'medium', due: 0, project: 'greenleaf', estimate: 45 },
  { key: 'tw-map', title: 'Vessel map with live AIS positions', status: 'in_progress', priority: 'urgent', due: -1, project: 'tidewater', estimate: 720, tags: ['maps'], subtasks: [['Integrate AIS websocket stream', 'done', 240], ['Marker clustering for dense ports', 'todo', 180]] },
  { key: 'tw-rbac', title: 'Role-based access (captain / ops / admin)', status: 'todo', priority: 'high', due: 5, project: 'tidewater', estimate: 480, tags: ['security'] },
  { key: 'tw-maint', title: 'Maintenance log CRUD', status: 'done', priority: 'medium', due: -4, project: 'tidewater', estimate: 360, completedDaysAgo: 3 },
  { key: 'tw-pdf', title: 'Export voyage reports to PDF', status: 'todo', priority: 'medium', due: 9, project: 'tidewater', estimate: 300 },
  { key: 'tw-tz', title: 'Fix timezone bug in voyage timeline', status: 'review', priority: 'high', due: 0, project: 'tidewater', estimate: 90, tags: ['bug'], description: 'Departure times are one hour off for vessels in Lisbon: timestamps were rendered in the browser timezone instead of the port timezone.' },
  { key: 'tw-docs', title: 'Write API docs for the ops team', status: 'todo', priority: 'low', due: null, project: 'tidewater', estimate: 240 },
  { key: 'sk-currency', title: 'Multi-currency pricing (JPY, USD, EUR)', status: 'done', priority: 'medium', due: -52, project: 'sakura', estimate: 360, completedDaysAgo: 53 },
  { key: 'sk-a11y', title: 'Booking widget accessibility audit', status: 'done', priority: 'medium', due: -50, project: 'sakura', estimate: 180, completedDaysAgo: 51 },
  { key: 'web-services', title: 'Rewrite services page copy', status: 'todo', priority: 'medium', due: 7, project: 'website', estimate: 180 },
  { key: 'web-cases', title: 'Add three new case studies (Greenleaf, Quanta, Sakura)', status: 'todo', priority: 'medium', due: 10, project: 'website', estimate: 360 },
  { key: 'web-analytics', title: 'Set up privacy-friendly analytics', status: 'todo', priority: 'low', due: null, project: 'website', estimate: 60 },
  { key: 'acme-sow', title: 'Revise Acme SOW: Okta SSO in milestone 2', status: 'in_progress', priority: 'urgent', due: 1, prospect: 'acme', estimate: 120, tags: ['sales'], description: 'Move SSO from M3 to M2; add dependency on a staging Okta tenant; keep the $18,000 total.' },
  { key: 'acme-gantt', title: 'Prepare Gantt chart for Acme (start 12 January)', status: 'todo', priority: 'high', due: 1, prospect: 'acme', estimate: 60, tags: ['sales'] },
  { key: 'acme-security', title: 'Fill in Acme vendor security questionnaire', status: 'done', priority: 'high', due: -7, prospect: 'acme', estimate: 90, completedDaysAgo: 7, tags: ['sales'] },
  { key: 'acme-w9', title: 'Send W-9 and certificate of insurance to Acme procurement', status: 'todo', priority: 'high', due: -1, prospect: 'acme', estimate: 30, tags: ['admin'] },
  { key: 'nw-v3', title: 'Draft Northwind retainer v3 with IP clause', status: 'todo', priority: 'high', due: 0, prospect: 'northwind', estimate: 90, tags: ['sales', 'legal'] },
  { key: 'harbor-baa', title: "Review Harbor Health's response to BAA redlines", status: 'todo', priority: 'medium', due: 3, prospect: 'harbor', estimate: 60, tags: ['legal'] },
  { key: 'lumen-scope', title: 'One-page scope for Lumen auth refactor', status: 'todo', priority: 'high', due: -2, prospect: 'lumen', estimate: 90, tags: ['sales'] },
  { key: 'bloom-cases', title: 'Pick two e-commerce case studies for Bloom', status: 'done', priority: 'medium', due: -11, prospect: 'bloom', estimate: 30, completedDaysAgo: 11 },
  { key: 'copper-est', title: 'Estimate Copperline listener analytics portal', status: 'todo', priority: 'medium', due: 1, prospect: 'copperline', estimate: 60, tags: ['sales'] },
  { key: 'fjord-reply', title: 'Reply to Fjord Studio Upwork inquiry', status: 'todo', priority: 'medium', due: 0, prospect: 'fjord', estimate: 20, tags: ['sales'] },
  { key: 'admin-invoices', title: 'Send monthly invoices', status: 'done', priority: 'high', due: -12, estimate: 60, completedDaysAgo: 12, tags: ['admin'] },
  { key: 'admin-tax', title: 'Quarterly estimated tax payment', status: 'todo', priority: 'urgent', due: 4, estimate: 60, tags: ['admin', 'finance'] },
  { key: 'admin-insurance', title: 'Renew professional liability insurance', status: 'todo', priority: 'high', due: 8, estimate: 45, tags: ['admin'] },
  { key: 'admin-rates', title: 'Update rate card for 2027 (+6%)', status: 'in_progress', priority: 'medium', due: 5, estimate: 60, tags: ['business'] },
  { key: 'admin-backup', title: 'Back up client repositories to cold storage', status: 'todo', priority: 'low', due: -3, estimate: 45, tags: ['admin'] },
  { key: 'learn-snowflake', title: 'Learn Snowflake basics for the Acme project', status: 'todo', priority: 'low', due: null, estimate: 240, tags: ['learning'] },
  { key: 'rec-weekly-review', title: 'Weekly review: plan next week', status: 'todo', priority: 'medium', due: 'nextFriday', estimate: 30, tags: ['routine'], recurrence: { freq: 'weekly', weekdays: [5] }, subtasks: [['Clear inbox and follow-ups', 'todo', 10], ['Update project boards', 'todo', 10], ['Block focus time for next week', 'todo', 10]] },
  { key: 'rec-timesheet', title: 'Log yesterday’s time', status: 'todo', priority: 'low', due: 0, estimate: 10, tags: ['routine'], recurrence: { freq: 'weekly', weekdays: [1, 2, 3, 4, 5] } },
  { key: 'rec-invoices', title: 'Send monthly invoices', status: 'todo', priority: 'high', due: 'monthStart', estimate: 60, tags: ['admin', 'routine'], recurrence: { freq: 'monthly', monthDay: 1 } },
  { key: 'admin-books', title: 'Bookkeeping: categorise expenses', status: 'done', priority: 'medium', due: -1, estimate: 60, completedDaysAgo: 1, tags: ['admin', 'finance'] },
];

type TimeSpec = [task: string | null, project: string | null, daysAgo: number, startHour: number, minutes: number, billable: boolean, description: string];

const TIME: TimeSpec[] = [
  ['gl-slots', 'greenleaf', 10, 9, 210, true, 'Slot capacity model + picker UI'],
  ['tw-maint', 'tidewater', 10, 14, 150, true, 'Maintenance log API'],
  ['tw-maint', 'tidewater', 9, 9.5, 180, true, 'Maintenance log forms and validation'],
  ['gl-stripe', 'greenleaf', 9, 14, 120, true, 'Stripe payment intents'],
  [null, null, 9, 17, 45, false, 'Inbox zero + invoicing'],
  ['tw-map', 'tidewater', 8, 9, 240, true, 'AIS websocket integration'],
  ['acme-security', null, 7, 10, 75, false, 'Acme security questionnaire'],
  ['gl-stripe', 'greenleaf', 7, 13, 165, true, 'Apple Pay / Google Pay'],
  ['tw-map', 'tidewater', 6, 9, 200, true, 'Map rendering performance'],
  ['gl-emails', 'greenleaf', 6, 14.5, 120, true, 'Order confirmation templates'],
  [null, null, 6, 17, 30, false, 'Northwind negotiation prep'],
  ['gl-stripe', 'greenleaf', 5, 9, 180, true, 'Refund webhooks'],
  ['tw-tz', 'tidewater', 5, 13.5, 60, true, 'Investigate Lisbon timezone report'],
  ['gl-demo', 'greenleaf', 4, 9.5, 40, true, 'Thursday demo'],
  ['tw-map', 'tidewater', 4, 11, 150, true, 'Vessel detail panel'],
  ['admin-rates', null, 4, 16, 50, false, 'Rate card research'],
  ['gl-stripe', 'greenleaf', 3, 9, 210, true, '3-D Secure handling'],
  ['tw-tz', 'tidewater', 2, 9, 95, true, 'Port timezone fix + tests'],
  ['gl-emails', 'greenleaf', 2, 11.5, 70, true, 'Email copy review fixes'],
  ['acme-sow', null, 2, 15, 80, false, 'Revise Acme SOW'],
  ['admin-books', null, 1, 9, 55, false, 'Bookkeeping'],
  ['gl-inventory', 'greenleaf', 1, 10.5, 140, true, 'POS CSV format exploration'],
  ['tw-rbac', 'tidewater', 1, 14, 120, true, 'RBAC policy design'],
  ['tw-map', 'tidewater', 0, 9, 90, true, 'Marker clustering spike'],
  ['nw-v3', null, 0, 11, 35, false, 'Retainer IP clause wording'],
];

interface InvoiceSpec {
  prospect: string;
  project?: string;
  status: 'draft' | 'sent' | 'paid';
  issuedDaysAgo: number;
  termsDays: number;
  paidDaysAgo?: number;
  items: [description: string, quantity: number, unitPrice: number][];
  /** Bill the project's billable time entries that are at least this many days old. */
  billTimeOlderThanDays?: number;
  notes?: string;
}

const INVOICES: InvoiceSpec[] = [
  { prospect: 'sakura', project: 'sakura', status: 'paid', issuedDaysAgo: 72, termsDays: 14, paidDaysAgo: 61, items: [['Booking widget: final delivery milestone (50%)', 1, 4250]], notes: 'Thank you for a great project!' },
  { prospect: 'summit', status: 'paid', issuedDaysAgo: 50, termsDays: 14, paidDaysAgo: 39, items: [['Shopify theme rebuild (fixed price)', 1, 7600]] },
  { prospect: 'tidewater', project: 'tidewater', status: 'paid', issuedDaysAgo: 32, termsDays: 14, paidDaysAgo: 0, items: [['Fleet portal milestone 1: discovery and architecture', 1, 4000], ['Design system setup', 12, 100]] },
  { prospect: 'greenleaf', project: 'greenleaf', status: 'sent', issuedDaysAgo: 20, termsDays: 14, items: [['Online ordering: project deposit (30%)', 1, 3600]], notes: 'Deposit as agreed in the SOW. Work started on receipt of the signed SOW.' },
  { prospect: 'tidewater', project: 'tidewater', status: 'sent', issuedDaysAgo: 7, termsDays: 14, items: [], billTimeOlderThanDays: 8 },
  { prospect: 'tidewater', project: 'tidewater', status: 'draft', issuedDaysAgo: 0, termsDays: 14, items: [['Hosting and uptime monitoring (monthly)', 1, 240]] },
];

interface DocSpec {
  title: string;
  kind: KnowledgeKind;
  content: string;
  tags: string[];
  prospect?: string;
  project?: string;
  daysAgo: number;
}

const DOCS_SPEC: DocSpec[] = [
  { title: 'Proposal template — fixed-price web app', kind: 'template', content: DOCS.PROPOSAL_TEMPLATE, tags: ['sales', 'proposal'], daysAgo: 60 },
  { title: 'Rate card 2026', kind: 'other', content: DOCS.RATE_CARD, tags: ['pricing', 'rates'], daysAgo: 45 },
  { title: 'SOW — Acme Analytics dashboard rebuild (v2)', kind: 'contract', content: DOCS.ACME_SOW, tags: ['sow', 'acme'], prospect: 'acme', daysAgo: 4 },
  { title: 'Meeting notes — Acme proposal review', kind: 'meeting', content: DOCS.ACME_MEETING, tags: ['acme', 'meeting'], prospect: 'acme', daysAgo: 5 },
  { title: 'Meeting notes — Northwind retainer negotiation', kind: 'meeting', content: DOCS.NORTHWIND_MEETING, tags: ['northwind', 'retainer'], prospect: 'northwind', daysAgo: 6 },
  { title: 'Case study — Greenleaf Grocers online ordering', kind: 'case_study', content: DOCS.GREENLEAF_CASE_STUDY, tags: ['case-study', 'ecommerce'], prospect: 'greenleaf', project: 'greenleaf', daysAgo: 15 },
  { title: 'Cold email template — technical audit offer', kind: 'template', content: DOCS.COLD_EMAIL_TEMPLATE, tags: ['outreach', 'email'], daysAgo: 30 },
  { title: 'Email template — proposal follow-up', kind: 'template', content: DOCS.PROPOSAL_FOLLOW_UP_TEMPLATE, tags: ['email', 'follow-up', 'sales'], daysAgo: 20 },
  { title: 'Email template — kickoff welcome', kind: 'template', content: DOCS.KICKOFF_WELCOME_TEMPLATE, tags: ['email', 'onboarding'], daysAgo: 25 },
  { title: 'Client onboarding checklist', kind: 'note', content: DOCS.ONBOARDING_CHECKLIST, tags: ['process', 'onboarding'], daysAgo: 90 },
];

/**
 * Builds a realistic dataset relative to `now` in the user's timezone: dates such as "due today",
 * "overdue" and "won this month" stay meaningful whenever the demo is (re)created.
 */
export function buildDemoData(userId: string, tz: string, now: Date = new Date()): DemoData {
  const clock = localClock(tz, now);
  const nowMs = now.getTime();
  const iso = (ms: number) => new Date(Math.min(ms, nowMs)).toISOString();
  const localAt = (dayOffset: number, hour: number) =>
    startOfLocalDay(addDays(clock.today, dayOffset), clock.tz).getTime() + Math.round(hour * 60) * 60_000;
  /** Past local time `daysAgo` days back at `hour`, never in the future. */
  const past = (daysAgo: number, hour: number) => iso(localAt(-daysAgo, hour));
  const daysAgoIso = (d: number) => iso(nowMs - d * 86_400_000);
  const date = (offset: number | null) => (offset === null ? null : addDays(clock.today, offset));

  const ids = new Map<string, string>();
  const id = (ns: string, key: string) => {
    const k = `${ns}:${key}`;
    if (!ids.has(k)) ids.set(k, randomUUID());
    return ids.get(k)!;
  };

  // Most recent contact per prospect, from the activity log.
  const lastContact = new Map<string, string>();
  const activities: Partial<Activity>[] = ACTIVITIES.map(([p, type, daysAgo, hour, content]) => {
    const occurredAt = past(daysAgo, hour);
    if (['call', 'email', 'meeting', 'proposal'].includes(type) && (!lastContact.has(p) || occurredAt > lastContact.get(p)!)) lastContact.set(p, occurredAt);
    return { id: randomUUID(), userId, prospectId: id('prospect', p), type, content, occurredAt, createdAt: occurredAt };
  });

  const positions = new Map<string, number>();
  const prospects: Partial<Prospect>[] = PROSPECTS.map((s) => {
    const createdAt = daysAgoIso(s.createdDaysAgo);
    let wonAt: string | null = null;
    if (s.stage === 'won') {
      const k = s.wonMonthsAgo ?? 0;
      const monthStart = startOfLocalDay(`${addMonths(clock.month, -k)}-01`, clock.tz).getTime();
      const target = monthStart + 7 * 86_400_000 + 15 * 3_600_000; // the 8th, 15:00 local
      wonAt = new Date(Math.max(monthStart + 60_000, Math.min(target, nowMs - 2 * 3_600_000))).toISOString();
    }
    const pos = positions.get(s.stage) ?? 0;
    positions.set(s.stage, pos + 1);
    const lostDate = s.stage === 'lost' ? daysAgoIso(30) : null;
    // Stage history (Round 4 analytics): lead → … → current stage, spread over the deal's life.
    const target = s.stage === 'won' ? 'won' : s.stage === 'lost' ? (s.lostFrom ?? 'lead') : s.stage;
    const path = HISTORY_STAGES.slice(0, HISTORY_STAGES.indexOf(target) + 1);
    const startMs = Date.parse(createdAt);
    const endMs = wonAt ? Date.parse(wonAt) : lostDate ? Date.parse(lostDate) - 86_400_000 : nowMs - (s.inStageDays ?? Math.max(1, Math.round(s.createdDaysAgo * 0.3))) * 86_400_000;
    let stageChangedAt = createdAt;
    const hops: [ProspectStage, ProspectStage][] = path.slice(1).map((to, i) => [path[i], to]);
    if (s.stage === 'lost') hops.push([target, 'lost']);
    hops.forEach(([from, to], i) => {
      const at = to === 'lost' && lostDate ? lostDate : iso(startMs + ((endMs - startMs) * (i + 1)) / Math.max(1, path.length - 1));
      stageChangedAt = at;
      const reason = to === 'lost' && s.lostReason ? ` — reason: ${s.lostReason}` : '';
      activities.push({ id: randomUUID(), userId, prospectId: id('prospect', s.key), type: 'stage_change', content: `Stage changed from ${cap(from)} to ${cap(to)}${reason}`, occurredAt: at, createdAt: at });
    });
    const updatedAt = [createdAt, lastContact.get(s.key), wonAt, lostDate].filter((v): v is string => !!v).sort().pop()!;
    return {
      id: id('prospect', s.key),
      userId,
      name: s.name,
      company: s.company,
      email: s.email,
      phone: s.phone ?? null,
      website: s.website ?? null,
      source: s.source,
      stage: s.stage,
      value: s.value,
      probability: STAGE_PROBABILITY[s.stage],
      tags: s.tags,
      notes: s.notes,
      lastContactedAt: lastContact.get(s.key) ?? null,
      lostReason: s.lostReason ?? null,
      position: pos,
      wonAt,
      expectedCloseDate: s.closeIn === undefined ? null : date(s.closeIn),
      stageChangedAt,
      createdAt,
      updatedAt,
    };
  });

  const followUps: Partial<FollowUp>[] = FOLLOW_UPS.map(([p, title, channel, offset, hour, done]) => {
    const dueAt = new Date(localAt(offset, hour)).toISOString();
    return {
      id: randomUUID(),
      userId,
      prospectId: id('prospect', p),
      title,
      channel,
      dueAt,
      done: !!done,
      completedAt: done ? dueAt : null,
      createdAt: iso(Math.min(new Date(dueAt).getTime(), nowMs) - 5 * 86_400_000),
    };
  });

  const projects: Partial<Project>[] = PROJECTS.map((s) => {
    const createdAt = daysAgoIso(Math.max(1, -(s.start ?? -1) + 2));
    return {
      id: id('project', s.key),
      userId,
      name: s.name,
      description: s.description,
      status: s.status,
      prospectId: s.prospect ? id('prospect', s.prospect) : null,
      budget: s.budget,
      hourlyRate: s.hourlyRate,
      color: s.color,
      startDate: date(s.start),
      dueDate: date(s.due),
      createdAt,
      updatedAt: createdAt,
    };
  });

  const tasks: Partial<Task>[] = [];
  const subtasks: Partial<Task>[] = [];
  const pos = new Map<string, number>();
  // Named anchors for recurring demo tasks: the coming Friday (today if Friday) and the next 1st of the month.
  const anchors = { nextFriday: (5 - isoWeekday(clock.today) + 7) % 7, monthStart: 0 };
  anchors.monthStart = Number(clock.today.slice(8, 10)) === 1 ? 0 : (Date.parse(`${addMonths(clock.month, 1)}-01T00:00:00Z`) - Date.parse(`${clock.today}T00:00:00Z`)) / 86_400_000;
  TASKS.forEach((s, i) => {
    const dueOffset = typeof s.due === 'string' ? anchors[s.due] : s.due;
    const createdAt = daysAgoIso(Math.max(1, Math.min(30, (dueOffset === null ? 10 : Math.abs(dueOffset) + 6) + (i % 4))));
    const completedAt = s.status === 'done' ? past(s.completedDaysAgo ?? 1, 16) : null;
    const p = pos.get(s.status) ?? 0;
    pos.set(s.status, p + 1);
    const taskId = id('task', s.key);
    tasks.push({
      id: taskId,
      userId,
      title: s.title,
      description: s.description ?? null,
      status: s.status,
      priority: s.priority,
      dueDate: date(dueOffset),
      estimateMinutes: s.estimate ?? null,
      projectId: s.project ? id('project', s.project) : null,
      prospectId: s.prospect ? id('prospect', s.prospect) : null,
      parentId: null,
      recurrence: s.recurrence ? normalizeRecurrence(s.recurrence, date(dueOffset)) : null,
      nextOccurrenceId: null,
      tags: s.tags ?? [],
      position: p,
      completedAt,
      createdAt,
      updatedAt: completedAt && completedAt > createdAt ? completedAt : createdAt,
    });
    (s.subtasks ?? []).forEach(([title, status, estimate], j) => {
      const done = status === 'done' ? past(2 + j, 15) : null;
      subtasks.push({
        id: randomUUID(),
        userId,
        title,
        description: null,
        status,
        priority: s.priority,
        dueDate: null,
        estimateMinutes: estimate ?? null,
        projectId: s.project ? id('project', s.project) : null,
        prospectId: s.prospect ? id('prospect', s.prospect) : null,
        parentId: taskId,
        tags: [],
        position: j,
        completedAt: done,
        createdAt,
        updatedAt: done && done > createdAt ? done : createdAt,
      });
    });
  });

  const timeEntries: Partial<TimeEntry>[] = TIME.flatMap(([task, project, daysAgo, hour, minutes, billable, description]) => {
    const start = localAt(-daysAgo, hour);
    const end = Math.min(start + minutes * 60_000, nowMs - 5 * 60_000);
    if (end - start < 60_000) return [];
    const startedAt = new Date(start).toISOString();
    const endedAt = new Date(end).toISOString();
    return [
      {
        id: randomUUID(),
        userId,
        description,
        taskId: task ? id('task', task) : null,
        projectId: project ? id('project', project) : null,
        startedAt,
        endedAt,
        minutes: minutesBetween(startedAt, endedAt),
        billable,
        invoiceId: null,
        invoiceItemId: null,
        createdAt: endedAt,
      },
    ];
  });

  const docs: Partial<KnowledgeDoc>[] = DOCS_SPEC.map((s) => {
    const createdAt = daysAgoIso(s.daysAgo);
    return {
      id: randomUUID(),
      userId,
      title: s.title,
      kind: s.kind,
      content: s.content,
      tags: s.tags,
      prospectId: s.prospect ? id('prospect', s.prospect) : null,
      projectId: s.project ? id('project', s.project) : null,
      wordCount: wordCount(s.content),
      createdAt,
      updatedAt: createdAt,
    };
  });

  // ---- invoices (numbers are sequential per issue year, like the real service)
  const taskTitles = new Map(TASKS.map((t) => [id('task', t.key), t.title]));
  const projectById = new Map(projects.map((p) => [p.id!, p]));
  const prospectSpec = new Map(PROSPECTS.map((p) => [p.key, p]));
  const numbers: string[] = [];
  const invoices: Partial<Invoice>[] = [];
  const invoiceItems: Partial<InvoiceItem>[] = [];
  for (const spec of [...INVOICES].sort((a, b) => b.issuedDaysAgo - a.issuedDaysAgo)) {
    const client = prospectSpec.get(spec.prospect)!;
    const invoiceId = randomUUID();
    const projectId = spec.project ? id('project', spec.project) : null;
    const issueDate = addDays(clock.today, -spec.issuedDaysAgo);
    const number = nextInvoiceNumber(numbers, issueDate.slice(0, 4));
    numbers.push(number);
    const createdAt = past(spec.issuedDaysAgo, 10);
    const lines: Partial<InvoiceItem>[] = [];
    if (spec.billTimeOlderThanDays !== undefined && projectId) {
      const cutoff = new Date(localAt(-spec.billTimeOlderThanDays + 1, 0)).toISOString();
      const rate = Number(projectById.get(projectId)?.hourlyRate ?? 95);
      const billable = timeEntries.filter((e) => e.projectId === projectId && e.billable && e.startedAt! < cutoff);
      const grouped = groupTimeIntoLines(
        billable.map((e) => ({ id: e.id!, taskId: e.taskId ?? null, taskTitle: e.taskId ? (taskTitles.get(e.taskId) ?? null) : null, projectId, projectName: projectById.get(projectId)?.name ?? null, description: e.description ?? null, minutes: e.minutes ?? 0, rate, startedAt: e.startedAt! })),
      );
      for (const line of grouped) {
        const itemId = randomUUID();
        lines.push({ id: itemId, description: line.description, quantity: line.quantity, unitPrice: line.unitPrice, amount: line.amount, source: 'time', minutes: line.minutes });
        for (const e of billable) if (line.entryIds.includes(e.id!)) Object.assign(e, { invoiceId, invoiceItemId: itemId });
      }
    }
    for (const [description, quantity, unitPrice] of spec.items) {
      lines.push({ id: randomUUID(), description, quantity, unitPrice, amount: lineAmount(quantity, unitPrice), source: 'manual', minutes: null });
    }
    lines.forEach((l, position) => invoiceItems.push({ ...l, userId, invoiceId, position, createdAt }));
    const totals = computeTotals(lines as { amount: number }[], 0, 0);
    const sentAt = spec.status === 'draft' ? null : past(spec.issuedDaysAgo, 11);
    invoices.push({
      id: invoiceId,
      userId,
      number,
      status: spec.status,
      prospectId: id('prospect', spec.prospect),
      projectId,
      clientName: client.name,
      clientCompany: client.company,
      clientEmail: client.email,
      clientAddress: null,
      issueDate,
      dueDate: addDays(issueDate, spec.termsDays),
      currency: 'USD',
      taxRate: 0,
      discount: 0,
      subtotal: totals.subtotal,
      taxAmount: totals.taxAmount,
      total: totals.total,
      notes: spec.notes ?? null,
      sentAt,
      // paidDaysAgo 0 = paid a couple of hours ago, so the demo always shows money collected this month.
      paidAt: spec.status === 'paid' ? (spec.paidDaysAgo ? past(spec.paidDaysAgo, 14) : daysAgoIso(2 / 24)) : null,
      createdAt,
      updatedAt: createdAt,
    });
  }

  // A few long-term copilot memories, as if the user had told the agent over time.
  const memories: Partial<AgentMemory>[] = DEMO_MEMORIES.map((mem, i) => {
    const at = daysAgoIso(30 - i * 4);
    return {
      id: randomUUID(),
      userId,
      content: mem.content,
      normalized: normalizeMemory(mem.content),
      category: mem.category,
      source: mem.source,
      pinned: mem.pinned ?? false,
      createdAt: at,
      updatedAt: at,
    };
  });

  // Saved views, as if the user had pinned their favourite filters.
  const viewSpecs: { name: string; scope: ViewScope; filters: Record<string, string> }[] = [
    { name: 'Urgent this week', scope: 'tasks', filters: { priority: 'urgent', due: 'week' } },
    { name: 'Sales follow-through', scope: 'tasks', filters: { tag: 'sales', view: 'list' } },
    { name: 'Routines', scope: 'tasks', filters: { recurring: 'true', view: 'list' } },
    { name: 'Upwork leads', scope: 'prospects', filters: { source: 'upwork' } },
  ];
  const views: Partial<SavedView>[] = viewSpecs.map((v, i) => ({ id: randomUUID(), userId, ...v, position: i, createdAt: daysAgoIso(20 - i), updatedAt: daysAgoIso(20 - i) }));

  return { prospects, activities, followUps, projects, tasks, subtasks, timeEntries, docs, invoices, invoiceItems, memories, views };
}

const DEMO_MEMORIES: { content: string; category: MemoryCategory; source: MemorySource; pinned?: boolean }[] = [
  { content: 'Keep client emails short (under 150 words), warm but direct, and sign off with "Best, Alex".', category: 'style', source: 'user', pinned: true },
  { content: 'I send invoices on the 1st and 15th of each month, with 14-day payment terms.', category: 'preference', source: 'agent' },
  { content: 'Deep work blocks are 9:00-12:00; schedule calls in the afternoon only.', category: 'preference', source: 'user' },
  { content: 'Northwind prefers quarterly prepayment and asks for a monthly hours report.', category: 'client', source: 'agent' },
  { content: 'I do not take projects under 2,000 USD unless they are referrals.', category: 'fact', source: 'user' },
];
