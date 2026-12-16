/** Long-form knowledge documents for the demo account (realistic content for RAG questions). */

export const PROPOSAL_TEMPLATE = `# Proposal template — fixed-price web application

## 1. Summary
Hi {{prospect.firstName}},

Thanks for walking me through {{project_name}}. This proposal summarises what I heard, how I would approach it, and what it costs. My goal is a predictable project: a fixed price per milestone, a demo every week, and no surprises on the invoice.

## 2. What I heard
- **Problem:** {{one-sentence problem in the client's words}}
- **Who it is for:** {{primary users and how many}}
- **What success looks like in 90 days:** {{measurable outcome, e.g. "dashboard loads in under 2 seconds"}}
- **Constraints:** {{deadline, existing stack, compliance requirements}}

## 3. Approach
I work in short, visible iterations:
1. **Discovery & design (week 1–2).** Stakeholder interviews, a clickable Figma prototype, the data model and an architecture note. You sign off on scope before any production code is written.
2. **Build (weeks 3–N).** Feature work in one-week sprints. Every Thursday you get a recorded demo (Loom) and a staging link.
3. **Hardening & launch.** Accessibility pass (WCAG 2.2 AA), performance budget, error monitoring, a handover session and written runbook.

## 4. Milestones and price
| Milestone | Deliverables | Price |
|---|---|---|
| M1 — Discovery & design | Prototype, data model, technical plan | {{m1_price}} |
| M2 — Core build | {{core features}} | {{m2_price}} |
| M3 — Launch | Hardening, docs, handover | {{m3_price}} |

Payment: 30% to book the start date, then the remainder split across milestones on acceptance. Invoices are due within 14 days.

## 5. What is included
- Two rounds of revisions per milestone.
- A **30-day bug-fix warranty** after launch (bugs against the agreed scope, fixed at no cost).
- Source code in your GitHub organisation from day one; you own all project-specific code on full payment.

## 6. What is not included
Content writing, paid third-party licences, and new features beyond the agreed scope. Changes are handled with a short change request: I estimate the impact on price and timeline and nothing changes until you approve it in writing.

## 7. Timeline
Earliest start: {{start_date}}. Estimated duration: {{weeks}} weeks. I keep two client slots at a time, so the start date is held for 7 days after this proposal is sent.

## 8. Next steps
Reply "approved" (or sign the attached SOW), and I will send the deposit invoice and a kickoff calendar invite with the agenda.

Best,
Alex Rivera — Independent Full-stack Developer
`;

export const RATE_CARD = `# Rate card 2026 — Alex Rivera

All prices in USD, excluding VAT. Valid until 31 December 2026; the 2027 card is in progress (target: +6%).

## Hourly rates
| Work type | Rate |
|---|---|
| Standard development (React, Node.js, NestJS, Python) | **$95/h** |
| Shopify theme work | $85/h |
| Shopify custom apps & checkout extensions | $95/h |
| Architecture, security reviews, technical due diligence | $120/h |
| Rush work (start within 48h, evenings/weekends) | +25% |

Minimum engagement: 10 hours. Time is tracked in 15-minute increments and every invoice includes a timesheet.

## Retainers
Retainers reserve capacity every month and are billed monthly in advance.
| Hours / month | Rate | Monthly |
|---|---|---|
| 20h | $90/h | $1,800 |
| 40h | $90/h | $3,600 |
| 60h | $85/h | $5,100 |

- Minimum term: 6 months.
- **12-month commitment: 10% discount.** Up to 12% when paid quarterly in advance (never more than 15%).
- Unused hours roll over for one month, capped at 10 hours.
- SLA: reply within 1 business day; critical production bugs acknowledged within 4 hours.

## Fixed-price projects
Fixed prices are estimated from the hourly rate plus a 15% risk buffer and split into milestones (typically 25/50/25). Typical ranges:
- Marketing site migration (Webflow/WordPress → Next.js): $5,000–$9,000
- Shopify Plus store with custom features: $8,000–$15,000
- Internal analytics dashboard (React + charts + RBAC): $15,000–$25,000
- HIPAA/FERPA-sensitive applications: add 20% for compliance work and documentation.

## Paid discovery
For unclear scopes I offer a 2-week paid discovery: $3,800 fixed, credited 50% against the build if the client continues.

## Payment terms
30% deposit to book, net 14 days, 1.5% monthly late fee. Accepted: bank transfer (ACH/SEPA), Stripe invoice. Travel billed at cost.
`;

export const ACME_SOW = `# Statement of Work — Acme Analytics dashboard rebuild

**Client:** Acme Analytics Inc. (contact: Sarah Chen, VP Product; technical owner: Mark Liu, CTO)
**Consultant:** Alex Rivera
**Version:** 2 (draft — includes Okta SSO in Milestone 2 as discussed in the proposal review)

## 1. Background
Acme's customer-facing analytics currently run on Metabase. Dashboards take 30+ seconds to load, there is no role-based access control, and exports are manual. Around 40 internal users and 300 customer accounts depend on them.

## 2. Objectives
1. Dashboards load in under 2 seconds (p95) for the 10 most-used reports.
2. Role-based access: admin, analyst, customer viewer.
3. Data refreshes from Snowflake at least **hourly** (Mark's main requirement).
4. Self-serve CSV/PDF exports.

## 3. Scope
### Milestone 1 — Discovery & design ($4,500)
- Interviews with 5 power users, audit of the 10 key reports.
- Clickable Figma prototype and a design system based on Acme's brand.
- Architecture note: React + Vite front end, NestJS API, Snowflake via a cached query layer.

### Milestone 2 — Core dashboards + SSO ($9,000)
- Rebuild of the 10 key reports with D3/Recharts.
- **Okta SSO (SAML/OIDC)** — moved here from Milestone 3 at the client's request. Dependency: Acme provides a staging Okta tenant by the start of Milestone 2.
- Hourly refresh job with failure alerts to Slack.

### Milestone 3 — RBAC, exports & launch ($4,500)
- Roles and permissions, audit log.
- CSV and PDF exports.
- Performance hardening, accessibility pass, handover and runbook.

**Total fixed price: $18,000.**

## 4. Timeline
Target start: **12 January**. Estimated duration 10 weeks. A Gantt chart is attached as Appendix A.

## 5. Acceptance
Each milestone is accepted when its deliverables are demonstrated on staging and the client confirms in writing, or 5 business days pass without documented defects.

## 6. Warranty and support
30-day bug-fix warranty after launch. Ongoing support available as a retainer (see rate card).

## 7. Commercial terms
30% deposit on signature, remaining amounts due on acceptance of each milestone, net 14. Two rounds of revisions per milestone. Changes to scope through written change requests.

## 8. Client responsibilities
Read-only Snowflake credentials, a staging Okta tenant, a named product owner available for a weekly 30-minute demo, and timely feedback (within 3 business days).

## 9. Paperwork before signature
Acme procurement requires a W-9 and a certificate of insurance (professional liability) from the consultant.
`;

export const ACME_MEETING = `# Meeting notes — Acme proposal review

**Attendees:** Sarah Chen (VP Product), Mark Liu (CTO), Alex Rivera
**Format:** 45-minute video call

## Summary
Acme is happy with the three-milestone, $18,000 fixed-price structure. Two changes were requested, and both are acceptable to me.

## Discussion
- **SSO:** Mark wants Okta SSO earlier because their customer success team already uses Okta. We agreed to move SSO from Milestone 3 into Milestone 2. My condition: Acme provides a staging Okta tenant before Milestone 2 starts, otherwise SSO moves back.
- **Start date:** they want to start on 12 January, after their code freeze.
- **Data freshness:** Mark's biggest concern. Their sales team looks at pipeline numbers every morning, so data must refresh at least hourly from Snowflake. I proposed a cached query layer with an hourly job and Slack alerts on failure.
- **Security:** they will send a short vendor security questionnaire (SOC 2 is not required for a solo contractor, but they want to know about laptop encryption, MFA and how secrets are stored).
- **Budget:** approved for Q1. Sarah needs procurement sign-off, which takes about a week.

## Promises I made
1. Send a revised SOW with Okta SSO in Milestone 2 **and a Gantt chart by next Tuesday**.
2. Reply to the security questionnaire within 48 hours of receiving it.
3. Share the Lattice case study recording (Loom) with Mark.

## Their action items
- Sarah: start procurement; send the W-9 and insurance requirements.
- Mark: provision a staging Okta tenant and read-only Snowflake credentials.

## My read
Strong fit and high intent. Risk: procurement delays could push the January start. Next step is to send the revised SOW quickly so it is in procurement before the holidays.
`;

export const NORTHWIND_MEETING = `# Meeting notes — Northwind Logistics retainer negotiation

**Attendees:** Marcus Webb (Head of Operations), Dana Ortiz (CFO), Alex Rivera

## Context
Northwind wants ongoing maintenance and improvements for their route-optimisation dashboard, which I built last spring. Proposed retainer: 40 hours/month at $90/h ($3,600/month), 6-month minimum.

## Points agreed
- **Discount:** Dana asked for 15% for a 12-month commitment. My rate card allows 10% for 12 months. We landed on **12% if paid quarterly in advance**, which works for their cash planning.
- **Rollover:** unused hours roll over for one month, **capped at 10 hours**. Dana insisted on the cap to keep the books simple.
- **SLA:** reply within one business day; critical bugs (dashboard down, wrong ETAs) acknowledged within 4 hours, including weekends during peak season (Nov–Dec).
- **Reporting:** a monthly summary of hours used and work delivered.

## Open point — IP ownership
Northwind's lawyer wants all IP produced under the retainer to belong to Northwind. I proposed: Northwind owns all business logic and project-specific code; I keep ownership of generic, reusable libraries (e.g. my chart components and auth helpers) and grant Northwind a perpetual, royalty-free licence to them. Marcus is fine with that; Dana will check with legal.

## Next steps
1. Me: send retainer agreement v3 with the IP clause wording and the 12%/quarterly terms.
2. Me: call Marcus to walk through the IP clause before it goes to legal.
3. Northwind: legal review, target signature before month end.

## Notes
Total contract value at 12 months: 12 × $3,600 × 0.88 = $38,016. Good anchor client for 2027 — worth protecting the relationship over the last 3% of discount.
`;

export const GREENLEAF_CASE_STUDY = `# Case study — Greenleaf Grocers: online ordering for a 4-store grocery chain

## The client
Greenleaf Grocers is a family-owned chain of four neighbourhood grocery stores. Before the project, phone orders were taken on paper and delivery slots were managed in a shared spreadsheet, which led to double-booked drivers and lost orders.

## The challenge
- Customers wanted to order online and pick a delivery slot.
- Each store has its own inventory, opening hours and delivery radius.
- Store managers are not technical; the admin had to be simple enough to use on a tablet in the stock room.
- Budget: $12,000 fixed, go-live in 8 weeks, before the holiday season.

## What I built
- A fast storefront (Next.js) with store selection by postcode and real-time stock levels.
- A **delivery-slot picker** with per-store capacity (drivers × slots) so slots can never be overbooked.
- **Stripe** checkout with Apple Pay / Google Pay and automatic refunds for out-of-stock substitutions.
- A store-manager dashboard: today's orders, picking lists, substitutions, driver assignment.
- Nightly CSV inventory sync from their existing point-of-sale system.

## Process
Weekly Thursday demos with the owner, Olivia Martin. We launched one store first as a pilot, fixed the issues it surfaced (mostly around substitutions), then rolled out to the other three stores two weeks later.

## Results (first 60 days)
- **22% of revenue** now comes through online orders.
- Phone order volume down 60%, freeing about 15 staff hours a week.
- Zero double-booked delivery slots since launch.
- Average order value online is 31% higher than in-store.

## Testimonial
> "Alex understood how a grocery store actually works — substitutions, drivers, the lot. The weekly demos meant we were never surprised." — Olivia Martin, Owner, Greenleaf Grocers

## Tech stack
Next.js, NestJS, PostgreSQL, Stripe, Vercel, Sentry.

## Why it matters for similar clients
Retail and e-commerce clients (for example Bloom Wellness on Shopify) usually face the same problems: inventory truth, fulfilment capacity and a checkout that does not leak conversions. The slot-capacity model and the substitution flow are reusable patterns.
`;

export const COLD_EMAIL_TEMPLATE = `# Cold email template — technical audit offer

Use for founders/CTOs at seed–Series B startups. Keep it under 120 words, one clear ask, no attachments in the first email.

---

**Subject:** {{prospect.company}}'s {{specific area}} — 3 quick wins

Hi {{prospect.firstName}},

I noticed {{specific observation: e.g. "your app's login screen takes ~4s to become interactive on mobile"}}. I help {{type of company}} teams fix exactly this kind of issue — most recently for {{reference client}}, where we cut {{metric}} by {{result}}.

I put together three concrete suggestions for {{prospect.company}} (about 10 minutes to read, no strings attached). Would it be useful if I sent them over?

Best,
Alex
Independent full-stack developer · React, Node.js, security reviews

---

## Follow-up 1 (3 business days later)
Hi {{prospect.firstName}}, bumping this in case it got buried — happy to send the three suggestions, or to step back if the timing is wrong.

## Follow-up 2 (7 business days later)
Last note from me: here is the first suggestion, no reply needed: {{one genuinely useful tip}}. If you'd like the other two, just reply "yes".

## Rules I follow
- Personalise the first line with something real (a release note, a job post, a talk). Never fake familiarity.
- One ask per email. The first ask is permission to send value, not a call.
- Stop after two follow-ups. Log every send as an activity in FreelancePilot and schedule the next follow-up.
- Track results: reply rate on this template is ~18% (Lumen Fintech came from it).
`;

export const ONBOARDING_CHECKLIST = `# Client onboarding checklist

Run this for every new client, ideally within 48 hours of the signed contract.

## Paperwork & money
- [ ] Signed SOW / contract stored in the client folder
- [ ] Deposit invoice sent (30%) — work starts when it is paid
- [ ] W-9 (US clients) and certificate of insurance sent if procurement asks
- [ ] Client added to the bookkeeping tool with payment terms (net 14)
- [ ] NDA / BAA / DPA signed if the project touches personal or health data

## Access
- [ ] Repository: code lives in the **client's** GitHub organisation from day one
- [ ] Staging and production hosting access (least privilege)
- [ ] Secrets shared through a password manager, never email or chat
- [ ] Analytics / error monitoring (Sentry) invites
- [ ] SSO or test accounts for every role in the product

## Communication
- [ ] Shared Slack channel or email thread agreed
- [ ] Weekly demo slot booked (I prefer Thursdays, 30 minutes)
- [ ] Single product owner named on the client side, with a backup
- [ ] Response-time expectations agreed (1 business day)

## Kickoff meeting agenda (60 min)
1. Goals and success metrics for the first 90 days
2. Users, top workflows, known pain points
3. Milestones, acceptance criteria and the change-request process
4. Risks and dependencies (data access, third parties, approvals)
5. Next two weeks: who does what

## In FreelancePilot
- [ ] Move the prospect to **Won** and create the project with budget and colour
- [ ] Create milestone tasks with due dates; link them to the project
- [ ] Schedule a follow-up for the first demo
- [ ] Add the SOW and meeting notes to the knowledge base, linked to the client

## After the first week
- [ ] Send a short "week 1" summary: done, next, blockers
- [ ] Confirm the deposit has cleared
- [ ] Ask what is going well and what to change
`;

export const PROPOSAL_FOLLOW_UP_TEMPLATE = `Subject: Quick follow-up on the {{prospect.company | "project"}} proposal

Hi {{prospect.firstName | "there"}},

I wanted to check in on the proposal I sent over. I know these decisions take a few people's time, so here is a short recap in case it helps the internal conversation:

- Scope: the milestones we discussed, each with a fixed price and a demo at the end
- Investment: {{prospect.value | "as quoted in the proposal"}}, invoiced per milestone
- Timeline: we can start within two weeks of signing; I am holding a slot for you until {{prospect.expectedCloseDate | "the end of the month"}}

If anything in the scope or the payment schedule doesn't fit how {{prospect.company | "your team"}} works, tell me and I will adjust it. Happy to jump on a 15-minute call with anyone who still has questions, including procurement or legal.

Thanks again for considering me for this.

Best,
{{me.firstName}}
{{me.businessName}}

---
Notes for myself: send 3-5 business days after the proposal. If there is no reply after the second follow-up, move the deal to "Stale" review in the pipeline insights, don't chase a third time in the same month. Always mention one concrete next step. Keep it under 150 words in the email body, never attach the proposal again unless asked. Reply rate on this template has been roughly 40% over the last year, mostly within two days. Clients who reply usually ask about payment terms or start dates, so have both ready.`;

export const KICKOFF_WELCOME_TEMPLATE = `Subject: Welcome aboard, {{prospect.firstName | "team"}}: next steps for kickoff

Hi {{prospect.firstName | "there"}},

Thank you for choosing {{me.businessName | "me"}} for this project. I'm looking forward to working with {{prospect.company | "your team"}}.

Here is how the first two weeks will look:

1. Kickoff call (60 minutes): goals, users, constraints and how we'll make decisions. I'll send two time options today.
2. Access: please invite me to your repository, staging environment and any design files. I never keep client data on personal devices and use hardware-key MFA everywhere.
3. Communication: a shared Slack channel (or email if you prefer), a written update every Friday, and a live demo every week on the same day and time.
4. Invoicing: the deposit invoice comes from my invoicing system with payment instructions; work starts once it is paid. My rate for changes outside the agreed scope is {{me.hourlyRate | "per the rate card"}} per hour, always agreed in writing first.

If anything about your internal process (security reviews, procurement, holidays) could affect the timeline, tell me now and I'll plan around it.

Talk soon,
{{me.name}}
{{me.email}}

---
Notes for myself: send on the day the deal is marked won. Create the project, the kickoff task and the deposit invoice the same day. Use the client onboarding checklist for the full list of setup steps (repository access, environments, analytics, error tracking, backups). Ask for one named decision maker and one technical contact.`;
