# FedEx DCA Platform: build plan

**Locked scope (agreed 20 Dec 2026).** This plan is the reference until the project is finished. The core features, stand-out features, three roles, stack and phase order below are fixed. Stretch items stay optional. Any scope change is written into this file before code changes.

Stack: Next.js 15 (App Router), TypeScript, PostgreSQL on Supabase, Drizzle ORM, Tailwind CSS, shadcn/ui, Recharts, Vercel, Vitest.

## 1. Problem statement coverage

Source: FedEx SMART Hackathon, "Reimagining Debt Collection Agency (DCA) Management through Digital & AI Solutions".

| Problem statement asks for | Feature that answers it |
| --- | --- |
| Centralize case allocation, tracking and closure | Case lifecycle, CSV bulk intake, auto-allocation, closure with archive |
| Enforce SOP-driven workflows and SLAs | Status state machine, SLA policies, automation rules, daily SLA job |
| Improve recovery efficiency and accountability | Priority queue, best-fit allocation, per-case owner, audit trail |
| Real-time dashboards and insights | Enterprise and DCA dashboards computed from live data |
| Structured collaboration with DCAs | Case notes thread, contact logs, payment records, notifications |
| AI/ML for prioritization and recovery prediction | Recovery probability model + priority score, with explanations |
| Workflow or low-code automation | Admin-editable automation rules ("if X then Y") |
| RPA for legacy system integration | CSV import + API-key ingestion endpoint |
| Secure role-based portals for DCAs | Multi-tenant orgs, 3 roles, server-side isolation |
| Reduced ageing and escalations, recovery predictability | KPI section on the dashboard, tracked month over month |
| Governance and compliance | Audit log, reason-required overrides, audit viewer and export |

## 2. Features

### Core (must ship)

1. **Organisations and roles.** Enterprise org (FedEx) plus one org per DCA. Roles: Enterprise Admin, DCA Manager, DCA Agent. Every query is scoped to the caller's org on the server; pages are guarded by `middleware.ts`.
2. **Case intake.** Create a single case, or upload a CSV batch with row-level validation and an import report.
3. **Case lifecycle.** Strict status workflow (section 6). Case detail page with timeline, notes, contact attempts and payments.
4. **Recovery prediction and prioritization.** Each open case gets a recovery probability and a priority score; the queue is sorted by priority.
5. **Best-fit allocation.** Auto-allocate one case or all unassigned cases; each decision stores its score breakdown. Admin override requires a reason.
6. **Agent assignment inside a DCA.** A DCA Manager assigns the agency's cases to its agents. An agent sees only their own cases.
7. **Contact logging and payments.** Agents log calls, emails and visits with an outcome. Payments are rows that update the case's paid amount in one transaction; a fully paid case auto-resolves.
8. **SLA engine.** Ageing and SLA status computed from dates; a daily Vercel Cron job raises alerts and escalates breaches.
9. **Dashboards.** Enterprise: overdue, recovered, recovery rate, SLA compliance, ageing buckets, DCA leaderboard, monthly trends. DCA: the same for their agency.
10. **Audit trail.** Every write logged with who, when, old and new values. Admin viewer with filters and CSV export.

### Stand-out (after core)

1. **Automation rules.** Admin builds rules from dropdowns, e.g. "no contact for 72 hours on a high-priority case → escalate and notify the DCA Manager". Rules run in the daily job.
2. **Legacy ingestion endpoint.** `POST /api/v1/ingest/cases` secured by an enterprise API key, for a legacy system or RPA bot.
3. **Explainable predictions.** The case page shows why the probability is what it is and why a DCA was chosen.
4. **Prediction accuracy panel.** For resolved cases, predicted probability vs actual outcome by probability band.
5. **In-app notifications.** Bell with unread count for SLA alerts, new allocations and escalations.
6. **DCA scorecard and capacity.** Max active caseload per agency, respected by allocation; scorecard with recovery rate, SLA compliance, average days to resolve, commission cost.

### Stretch (optional)

- Gemini-written case summary and suggested next action, shown as a suggestion only.
- Email reminders to customers through a mail provider's free tier.

## 3. Architecture

```
Enterprise portal ─┐
DCA portal ────────┼─> middleware.ts (session check, role guard on pages)
                   │        │
Legacy system / ───┼──> API route handlers (REST, zod validation, typed errors)
RPA bot (API key)  │        │
Vercel Cron ───────┘        ▼
(daily, secret)        Services (business rules, workflow, transactions, audit log) ──> Engine (probability, priority, best-fit)
                            │
                            ▼
                       Repositories (Drizzle ORM, every query org-scoped)
                            │
                            ▼
                       PostgreSQL on Supabase
```

| Piece | Role | Why |
| --- | --- | --- |
| Next.js 15 (App Router) | Pages for both portals + REST API routes | One codebase and one deploy |
| TypeScript | All code, shared types between UI and API | Compile-time checks across layers |
| PostgreSQL (Supabase) | System of record | Relational data, foreign keys, enums, transactions |
| Drizzle ORM | Schema, migrations, typed queries | SQL-like, light on serverless |
| zod | Request validation | One schema validates and types input |
| bcryptjs + DB sessions | Login and sessions | Hashed passwords; sessions revocable instantly |
| Tailwind + shadcn/ui | Interface | Consistent, accessible components |
| Recharts | Dashboards | Already in the project |
| Vercel + Vercel Cron | Hosting and daily jobs | Zero-config deploys; scheduled SLA and rule runs |
| Vitest | Unit tests | Fast, TypeScript-native |

## 4. Data model changes

The existing tables stay. Drizzle migrations are the only schema source.

| Table | Change | Why |
| --- | --- | --- |
| `organizations` | New: id, name, type (`enterprise` or `dca`) (`api_key_hash` dropped in Phase 8: keys live in `api_keys`) | The tenant |
| `users` | Add `org_id`; role enum: `enterprise_admin`, `dca_manager`, `dca_agent` | Tenant scoping and RBAC |
| `dca_agencies` | Add `org_id`, `max_active_cases`, `specializations` (array) | Link to tenant; capacity |
| `cases` | Add `enterprise_org_id`, `assigned_agent_id`, `priority_score`, `recovery_probability`, `closed_at`; status and stage become enums; drop stored `aging_days`, `time_remaining`, `sla_status` | Ageing and SLA computed from dates |
| `customers` | Add `enterprise_org_id`, `segment` (consumer or commercial) | Scoping; model feature |
| `contact_attempts` | New: case, agent, channel, outcome, notes, at | Contact history |
| `allocation_decisions` | New: case, chosen agency, scores per agency (jsonb), method (auto or override), reason, by | Explanation and override audit |
| `sla_policies` | New: priority, hours to first contact, hours to resolve, escalation target | SLA rules as data |
| `automation_rules` | New: name, trigger, conditions (jsonb), actions (jsonb), active | Low-code automation |
| `import_batches` | New: source (csv or api), file name, rows ok, rows failed, errors (jsonb), by | Intake audit |
| `notifications` | New: user, type, case, message, read_at | In-app alerts |
| `api_keys` | New (Phase 8): enterprise, name, prefix, key hash, created by, last used, revoked at and by | Ingestion API keys, several per enterprise, revocable |
| `cases` (Phase 8) | Add `external_account_id`, unique per enterprise | Idempotent ingestion |
| `case_notes`, `payment_records`, `sla_alerts`, `activity_logs`, `dca_performance_metrics`, `completed_cases_archive` | Keep; add `org_id` where missing; add APIs that write to them | Already designed |

Status values use one spelling (`payment_plan`, `written_off`), enforced by the enum.

### Tenancy decisions (Phase 2)

- `org_id` columns: `users.org_id`, `dca_agencies.org_id` (unique: one agency per DCA org), `cases.enterprise_org_id`, `customers.enterprise_org_id`, `completed_cases_archive.enterprise_org_id`, and on `activity_logs` both `org_id` (the actor's org) and `enterprise_org_id` (the enterprise that owns the data). `case_notes`, `payment_records`, `sla_alerts` and `dca_performance_metrics` get no copy: they are scoped through their parent case or agency.
- `cases.assigned_agent_id` is added in Phase 2 so agents see only their own cases; the assignment screen comes in Phase 3.
- Visibility: Enterprise Admin sees its enterprise's cases, customers and activity, and all agencies; DCA Manager sees its agency's cases, the customers of those cases, its own agency and its org's activity; DCA Agent sees only cases assigned to them and its own activity.
- Another tenant's row returns 404 (it is never found by a scoped query). 403 stays for role and field rules.
- Migration `0001` backfills existing rows: `admin` becomes `enterprise_admin` in the enterprise org, `dca` becomes `dca_manager` in a new DCA org per agency. It aborts (and rolls back) if a DCA user or agency cannot be matched. `dca_agencies.user_id` is kept for now and no longer used for scoping.
- Page access: every page is open to all three roles (data is scoped) except `/dca-performance`, which DCA Agents cannot open, and (from `v0.7.0`) `/automation` and `/audit-log`, which only Enterprise Admins can open. Middleware reads the role from an HMAC-signed cookie (`AUTH_SECRET`); the API stays the security boundary.

## 5. Prediction, prioritization and allocation engine

Plain TypeScript in `src/server/engine/`, no ML library. Runs on case creation, on every contact or payment, and in the daily job.

### 5.1 Recovery probability

A case counts as recovered if it closed with at least 80% of the overdue amount paid. Segment = amount band (under 25k, 25k–1L, over 1L) × ageing band (0–30, 31–90, 91–180, 180+ days) × customer risk level.

```
p_base = (recovered_s + α · p_global) / (n_s + α),   α = 10
logit(p) = logit(p_base) + 0.4 · (credit − 650) / 100 + 0.5 · promises − 0.3 · failedStreak
```

`promises` = "promise to pay" outcomes in the last 30 days; `failedStreak` = consecutive unanswered contacts. Weights start hand-set and are checked against the accuracy panel.

### 5.2 Priority score

```
priority = p × overdue × urgency
urgency  = min(2, 1 + ageingDays / 90) × (1.5 if SLA at risk)
```

Converted to a 0–100 percentile across open cases; the priority label (critical, high, medium, low) is derived from the percentile.

### 5.3 Best-fit DCA

For each eligible agency (active, under its case cap):

```
fit = 0.45 · R(a,s) + 0.25 · SLA(a) + 0.15 · specMatch + 0.15 · (1 − load / capacity)
```

`R` = agency's smoothed recovery rate in the case's segment; `SLA` = SLA compliance over 90 days; `specMatch` = 1 if specialization matches the customer segment. Highest score wins; ties go to lower load. The full score table is saved in `allocation_decisions`.

### 5.4 Batch allocation

Unassigned cases sorted by priority (highest first), assigned one by one while agency load updates in memory. Written in one transaction.

### 5.5 Seed data and tests

Seed: about 3 DCAs and 250 historical resolved cases with realistic patterns. Vitest covers smoothing on small segments, probability bounds, priority ordering, capacity limits, skipping paused agencies, and deterministic batch allocation.

### Engine decisions (Phase 4)

- **Pure engine.** `src/server/engine/` takes plain data and the current time as arguments: no database calls, no `Date.now()`, no ML library. Services load the data and write the results.
- **Training data.** Only final cases count: `closed` and `written_off`. Recovered = closed with paid ≥ 80% of the overdue amount. Historical ageing is measured at allocation (`assigned_at` − due date; `created_at` if never allocated); open cases use ageing today. Agency rates R(a,s) are smoothed toward the segment rate with α = 10.
- **Probability inputs.** The amount used is the outstanding amount (overdue − paid). No credit score adds 0. `promises` = `promise_to_pay` outcomes in the last 30 days; `failedStreak` = trailing `no_answer` and `wrong_contact` attempts. The result is clamped to [0.01, 0.99]. Adjustments are applied in a fixed order (credit, promises, failed streak); each is explained in log-odds and as the change in percentage points it causes, e.g. "Credit score 720 → +7 pts".
- **Priority.** "SLA at risk" = `sla_status` at-risk or breached. The score is the percentile of the raw value among the enterprise's open cases; the label comes from it: ≥ 90 critical, ≥ 70 high, ≥ 30 medium, else low. The label replaces the manual priority: `PATCH` and create no longer take `priority`, and the CSV `priority` column is ignored with a note in the import report.
- **SLA(a).** Share of the agency's cases closed in the last 90 days whose `sla_status` was not breached, smoothed toward the overall rate (α = 10). Replaced by the policy-based figure in Phase 5.
- **Recompute.** Runs on case creation, import, contact attempt, payment and allocation. The event's transaction updates that case's probability; right after commit, a re-rank (under a per-enterprise advisory lock) recomputes the percentiles from stored columns and updates only the cases whose score or label changed. Recomputing inside the event transaction could deadlock concurrent payments. A full recompute is available as `POST /api/engine/recompute` (admin) and as `npm run engine:recompute`, which runs the same service directly against the database (`DIRECT_URL`, else `DATABASE_URL`, from `.env.local` or the environment), so a release needs no admin session.
- **Scope.** Recompute needs enterprise-wide history even when an agent logs a contact, so the engine services use `enterpriseScope(enterpriseOrgId)`: the same reach as that enterprise's admin, used only inside engine services and never returned to the client. The user receives only its own case's new values.
- **Allocation.** Auto-allocation applies only to `unassigned` cases. Any manual choice is an override and needs a reason; the engine's score table is still stored, so the audit shows the recommendation next to the choice. Only `active` agencies are eligible for auto-allocation (`paused`, `flagged` and `terminated` are skipped). Overriding to a `paused` or `terminated` agency returns 409; overriding to a `flagged` agency or past the case cap is allowed. If no agency is eligible the case stays unassigned and the report says why. Allocation moves to `POST /api/cases/:id/allocate` (`auto`, `override`, `unassign` with reason, only from `allocated`); `PATCH` and create no longer take `dcaAgencyId`, so new cases start unassigned. Batch allocation: `POST /api/allocations/batch` with optional `caseIds`.
- **Concurrency and determinism.** Allocation locks the chosen agency row and recounts its load, so concurrent allocations cannot pass a cap. Batch allocation locks the cases and eligible agencies in one transaction, processes cases by priority score then case number, and breaks ties by lower load then agency id.
- **Visibility.** "Why this DCA?" (`GET /api/cases/:id/allocation`) is admin-only, since it shows every agency's rates and load; DCA users get 403. The probability explanation (`GET /api/cases/:id/score`) is visible to anyone who can see the case.
- **Audit.** Contact and payment audit rows include the new probability; each allocation (auto or override) records its own row and a batch adds one summary row; a full recompute records one row. The re-rank alone records none (derived values).
- **Data model (migration `0003`, additive).** `dca_agencies.max_active_cases` (default 50) and `specializations` (array, backfilled from `specialization`; `both` → consumer and commercial; the service keeps both columns in step); `customers.segment` (`consumer` | `commercial`, default `consumer`); `cases.recovery_probability` and `cases.priority_score` (nullable until the first recompute); `allocation_decisions` (case, enterprise, chosen agency, method `auto` | `override`, scores jsonb, probability and priority at decision time, reason, batch id, decided by). `cases.ai_probability` stays in the table but is no longer used; `ai_next_action` and `ai_est_resolution` are left for Phase 6.
- **Seed.** A third agency (Northstar Collections, with a manager in `demo-accounts.json`), customer segments, agency caps and specializations, and 250 historical cases `HIST-0001`–`HIST-0250` from a seeded random generator, closed over the last 12 months (recovered ones with a payment and an archive row). The seed is idempotent and ends with a full recompute.
- **Tests.** Vitest (`npm test`, also run by `npm run check`) covers the 5.5 list.

## 6. SOP workflow and SLA rules

The service layer rejects any transition not listed. Role checks: only admins write off or reopen; only the assigned DCA moves a case from Allocated to Contacted.

```
Unassigned → Allocated → Contacted → Negotiating → Payment plan → Resolved → Closed (archived)
Any open state --(SLA breach or rule)--> Escalated → Legal review → Written off
                                                     Legal review → Resolved
Escalated → Negotiating (when contact resumes)
Any open state → Resolved (automatically when fully paid)
```

### Workflow decisions (Phase 3)

Transitions the service accepts (anything else returns 409 `invalid_transition`; a role rule returns 403):

| From | To | Who |
| --- | --- | --- |
| unassigned | allocated | Admin, by allocating the case to an agency (not a status change) |
| allocated | contacted | The case's agency only (its manager or the assigned agent); also automatic on the first contact attempt with a reached outcome |
| contacted | negotiating | The case's agency, or admin |
| negotiating | payment_plan | The case's agency, or admin |
| any open state | escalated | Admin or DCA manager; the SLA job and rules from Phase 5 |
| escalated | negotiating | The case's agency, or admin |
| escalated | legal_review | Admin |
| negotiating, payment_plan, legal_review | resolved | Admin only, with a required reason (negotiated settlement) |
| any open state | resolved | Automatically, when payments cover the full overdue amount; DCA users never resolve by hand |
| legal_review | written_off | Admin, with a required reason |
| resolved | closed | Admin; writes the `completed_cases_archive` row in the same transaction. `closed` is final |
| resolved, written_off | allocated (unassigned if no agency) | Admin reopen, with a required reason |

- Open states: unassigned, allocated, contacted, negotiating, payment_plan, escalated, legal_review. "Payment plan → Negotiating" for a missed instalment comes with the Phase 5 rules.
- Allocation: allowed only on open cases. Re-allocating resets the status to `allocated` and clears the agent; unassigning is allowed only from `allocated`.
- Status changes have their own endpoint (`POST /api/cases/:id/status`). `PATCH /api/cases/:id` no longer accepts `status`, `paidAmount`, `isEscalated`, `lastContact`, `contactAttempts` or `stage`: they are derived from transitions, payments and contact attempts. DCA users may PATCH only `nextFollowUp` and `notes`.
- Notes, contact attempts and payments belong to the case and are scoped through it: the agency holding the case sees its full history. Private notes are admin-only. The case timeline shows a DCA user the audit rows of its own org and of the enterprise, never another DCA org's.
- Contact attempts: channel `call | email | visit`; outcome `reached | no_answer | promise_to_pay | refused | dispute | wrong_contact`. Logged by the case's agency; each one updates the case's last contact and attempt count.
- Payments: recorded by the case's agency or admin, only on an open case with an agency; amount above 0 and at most the amount still owed. The payment row, the paid amount, the automatic resolve and the audit rows commit in one transaction with the case row locked.
- Agent assignment: a DCA manager assigns its agency's open cases to `dca_agent` users of its own org. Admins do not assign agents.
- CSV import (admin): at most 1 MB and 500 rows. The parser handles quoted fields with commas and escaped quotes, CRLF line endings, a UTF-8 BOM and trailing empty lines. Customers are matched by email within the enterprise, otherwise created. Valid rows are imported together in one transaction; invalid rows are rejected and listed in the import report with row number and reason. Imported cases start unassigned.
- Migration `0002` adds `contact_attempts` (scoped through its case), `import_batches` (with `enterprise_org_id`) and `cases.closed_at` (backfilled for existing closed cases); existing rows are kept.
- UI: actions the current role cannot perform are hidden or disabled. On pages whose buttons are still toast-only, they are only hidden for roles that could not perform them; making them real is left to later phases.

### SLA policy defaults (editable by admin)

| Priority | First contact within | Resolve within | On breach |
| --- | --- | --- | --- |
| Critical | 24 hours | 30 days | Escalate, notify admin and DCA Manager |
| High | 48 hours | 45 days | Escalate, notify DCA Manager |
| Medium | 72 hours | 60 days | Mark at risk at 80% of the window, alert |
| Low | 5 days | 90 days | Alert only |

### Seeded automation rules

- No logged contact for 72 hours on a high or critical case → escalate and notify the DCA Manager.
- Three failed contacts in a row → move the case to the agency's review list.
- Agency SLA compliance below 70% for 30 days → flag the agency and stop new auto-allocations to it.
- Payment plan with a missed instalment → back to Negotiating, alert the assigned agent.

### SLA, automation and governance decisions (v0.7.0)

- **SLA status is computed, never stored.** A pure function in `src/server/engine/sla.ts` (Vitest-tested) applies the enterprise's policy for the case's current priority label:
  - First-contact window: from `assigned_at` to `first_contact_at`.
  - Resolve window: from `assigned_at` to `resolved_at`, plus `sla_extension_hours`.
  - Unassigned cases have no running clock ("not started").
  - Status: `on-track`, `at-risk` (80% of an open window used), `breached`, or `met` for final cases that met both windows. A `written_off` case is judged by its write-off date: written off inside the resolve window counts as met, after it as breached. Counting every write-off as breached was dropped (22 Dec 2026): with 30% of the history written off, it held every agency near 60% compliance, and Rule 3 would have flagged them all.
  - Ageing is days since the due date, as the engine already computes it.
  - Priority's "SLA at risk" and the agency figure SLA(a) both use this computed status.
- **Columns (migration `0004`, additive):**
  - `cases.first_contact_at`: backfilled from the earliest contact attempt, otherwise `last_contact`.
  - `cases.resolved_at`: backfilled from `closed_at`, else `updated_at`.
  - `cases.status_changed_at`: set on every status change; backfilled. Rule 4 measures from it when a plan has no payment yet.
  - A case already past first contact with no recorded contact counts as contacted at allocation.
  - `cases.sla_extension_hours`.
  - `cases.review_flagged_at` and `review_reason`.
  - `sla_alerts.dedupe_key` (unique) and `kind`.
  - `dca_performance_metrics`: unique (agency, period start), plus `escalation_rate`, `median_first_contact_hours` and `commission_cost`.
  - New tables `sla_policies`, `automation_rules` and `notifications`.
  - The 4 default policies and 4 seeded rules are inserted for every existing enterprise in the migration, so production needs no re-seed.
  - Each policy row stores:
    - `first_contact_hours` and `resolve_hours`
    - `at_risk_percent` (80)
    - `alert_at_risk`: on for critical, high and medium; off for low ("alert only" = breach alert)
    - `escalate_on_breach`: on for critical and high
    - `notify_roles`: critical → admin and DCA Manager; high → DCA Manager; medium and low → none, so their alerts appear on SLA Monitoring only

- **Migration `0005` (additive):** `dca_performance_metrics.enterprise_org_id` (backfilled; not null). The unique key becomes (agency, enterprise, month). Agencies serve every enterprise, so each snapshot covers one enterprise's cases and an admin sees only its own figures.
- **Columns dropped (migration `0006`, applied after the new code is deployed):** `aging_days`, `time_remaining`, `sla_status`, `sla_deadline`, `ai_probability`, `ai_next_action`, `ai_est_resolution`.
- **SLA extension:** `POST /api/cases/:id/sla-extension` (admin, reason required) adds hours to the resolve window.
- **Seeded rules, made concrete:**
  - Rule 2: the case's "review list" is `review_flagged_at`. It appears under a "Review" filter for the DCA Manager and clears when a contact with a `reached` or `promise_to_pay` outcome is logged.
  - Rule 3: the agency's SLA compliance over the last 30 days is below 70%, with at least 10 cases finished (closed or written off) in the window; with fewer, the rule does not fire. The minimum is a constant shown in the rule builder.
    - The seeded history gives every agency at least 10 cases finished in the last 30 days at about 80% compliance, so Rule 3 does not fire on seed data.
    - To demo it, raise the threshold in the rule builder (e.g. below 90%) and run the SLA job. The agency is set to `flagged`, which auto-allocation already skips. An admin un-flags it with the agency PATCH.
  - Rule 4: there is no instalment schedule in the data, so "missed instalment" means a `payment_plan` case with no payment for N days (default 30, set in the rule).
- **Rule builder:** fixed fields, operators and actions in dropdowns, validated by zod; evaluation is pure code in `src/lib/automation/rules.ts` (shared with the rule builder, so it has no server imports).
  - Case-rule fields: hours since last contact, priority, failed contact streak, status, days since last payment.
  - Agency-rule field: SLA compliance over 30 days.
  - Actions: escalate, set status to negotiating, flag for review, flag agency, notify (admin, DCA Manager or assigned agent).
- **Daily job (`runDaily`), per enterprise, under an advisory lock:**
  - Raises SLA alerts and applies the policy's breach actions.
  - Runs the active rules.
  - Upserts `dca_performance_metrics` snapshots for the last 12 months, rebuilt on every run (cheap, and late payments or edits are picked up).
  - Re-running is safe: alerts and notifications carry a unique `dedupe_key`, and snapshots upsert on (agency, month).
  - Audit: one row per escalation or status change, plus one summary row per run, which includes what each rule did.
  - Entry points: `GET /api/cron/daily` (Vercel Cron, `Authorization: Bearer CRON_SECRET`, all enterprises), `POST /api/sla/run` (admin, own enterprise) and `npm run sla:run`.
  - The run returns, and `npm run sla:run` prints, a summary:
    - each agency Rule 3 flagged, with its compliance
    - the number of cases escalated, flagged for review and moved to negotiating
    - the number of SLA alerts and notifications created
  - This summary is reported after the first run on dev and again after the first run in production.
- **Notifications:** sent for new allocations (to the agency's managers), escalations and SLA alerts (to the roles named in the policy), and rule actions. A user sees only their own. Marking one as read records no audit row (the user's own inbox state); creating one is audited through the action that caused it.
- **Prediction accuracy:**
  - The prediction is the probability stored in the case's first `allocation_decisions` row; the outcome is whether a `closed` or `written_off` case was recovered. Results are grouped into five 20-point bands.
  - No data leakage: for each `HIST-*` case, the seed computes that probability from a model trained only on cases that were final (closed or written off) before that case's allocation date, not from the model trained on all 250. The panel states this method.
  - Cold start: a prediction is left out when fewer than 20 final cases had finished before its allocation (`ACCURACY_MIN_TRAINING_CASES`). The panel states this rule and how many predictions it left out. On the dev seed it leaves out 44 of 276, which were the earliest allocations; some of those were predicted near 1% from a single earlier case.
- **Demo cases' SLA timestamps:** `npm run db:seed-demo` aligns each open, allocated demo case (`DCA-2026-*`) once to the seed's allocation and first-contact times, counted from that run. Demo cases seeded before v0.7.0 had their creation time as allocation and a first contact before it. A "demo seed" audit row marks each aligned case, so later runs leave it alone. The production release runs it once.
- **Dashboards and KPIs (`GET /api/dashboard`, key `kpis`), over the cases the caller sees:**
  - Recovery rate: paid ÷ overdue of the cases finished (closed or written off) in the period, per month and over 12 months. This is the section 8 "recovered ÷ allocated" figure, counted when a case's outcome is known.
  - Average ageing of open cases, escalation rate (escalated or legal review ÷ open), and ageing buckets of open cases.
  - SLA compliance (met ÷ due), median hours to first contact, and audit coverage, over the last 30 days. Each case is judged by its own enterprise's policy.
  - Cost of collection per DCA: commission on payments received ÷ amount received, over 12 months.
  - Audit coverage: of the payments, contact attempts and notes recorded in the last 30 days, the share with an audit row. The demo seed now writes a labelled "demo seed" audit row for each record it inserts directly (backfilled on the next `npm run db:seed-demo`).
  - A 12-month trend with the same figures per month. The same calculation (`periodFigures`) builds the monthly snapshots.
- **Scorecards:** `GET /api/dca-agencies/scorecards` and `GET /api/dca-agencies/:id/scorecard` (admin: every agency; DCA Manager: its own, else 404; agent: 403). Each has the last 30 days, the last 12 months against the agency's target, capacity used and the monthly snapshots.
- **Audit log:** `GET /api/activity-logs` adds `offset`, an `entityId` filter and a `total` of matching rows. `GET /api/activity-logs/export` (admin) returns the filtered rows as CSV, up to 10,000 (more: 400, narrow the filters); cells starting with = + - @ are prefixed with ' so spreadsheets do not run them; the export is audited.
- **Login role tab:** `POST /api/auth/login` requires `role`. The password is checked first:
  - Wrong password: 401 "Invalid email or password", whatever the tab.
  - Right password, wrong role: 403 `role_mismatch` with "This is a DCA Manager account. Switch to the DCA manager tab to sign in." (the tab name in sentence case since v0.8.0). No session and no cookies are created.
- **Toast-only buttons.** Each one is wired to a real endpoint or removed:
  - SLA Monitoring keeps escalate, legal review, resolve, extend SLA, bulk escalate and extend, alert read, refresh and export. It drops reminders, pause SLA, bulk pause and reassign, and call and email.
  - DCA Performance keeps pause/resume, flag, set target, export and print. It drops reallocate, contact, deadline, remove from rotation, assign priority cases, note and share.
  - The same applies on the Dashboard and Recovery Insights.

## 7. Build phases

Each phase ends in a working app, a `--no-ff` merge to `main`, a tag and a `CHANGELOG.md` entry.

### Phase 0: Clean-up — `v0.2.0` (done)

- [x] Remove Orchids tooling, duplicate `hero.png` folder, fake ChatBot, unused packages
- [x] Remove `ignoreBuildErrors` and fix type errors
- [x] Remove duplicate hooks and seed script, `schema.sql` and outdated docs

### Phase 1: Foundations — `v0.3.0` (done)

- [x] Folder layout: `app/api` (routes) → `server/services` → `server/repositories` → `server/engine` (`server/engine` is created with its first code in Phase 4)
- [x] zod schemas for every request body and query; one typed error class mapped to HTTP codes
- [x] `middleware.ts` for page guards; a `withAuth(role)` wrapper for API routes
- [x] First Drizzle migration with enums

### Phase 2: Tenancy and roles — `v0.4.0` (done)

- [x] `organizations` table, `org_id` columns, three roles
- [x] One `scoped(user)` helper used by every repository query
- [x] Split `/api/app-data` into scoped endpoints so DCA users never receive other tenants' data
- [x] Tests: a DCA user cannot read, update or list another agency's cases
- [x] If the session check fails with a server error (500), the client shows an error or goes to `/login`, never "Loading..." forever

### Phase 3: Case lifecycle — `v0.5.0`

- [x] Status state machine enforced in the service layer
- [x] Case detail page: timeline, notes, contact attempts, payments
- [x] Payment endpoint in a transaction; auto-resolve when fully paid; archive on close
- [x] Contact attempts logged by the case's agency
- [x] CSV import with validation and an import report
- [x] DCA Manager assigns cases to agents
- [x] Actions the current role cannot perform are hidden or disabled, not left to fail with a 403
- [x] Cases page: the "Cleared" list shows archived cases instead of sample data
- [x] Cases page: the status dropdown is empty for `unassigned` cases; fix it
- [x] Cases page: the "Selected Case Details" panel shows hard-coded data; show the selected case

### Phase 4: Engine — `v0.6.0` (done)

- [x] Recovery probability, priority score, best-fit fit score
- [x] Single and batch auto-allocation with `allocation_decisions`
- [x] Override with reason; "Why this DCA?" panel
- [x] Realistic seed history; Vitest unit tests
- [x] Recompute on creation, import, contact, payment and allocation; `npm run engine:recompute` and `POST /api/engine/recompute`
- [x] Probability explanation on the case detail page (log-odds and percentage points per adjustment)
- [x] Engine probability and priority replace the seeded and random `aiProbability` in the UI
- [x] Agency case cap and specializations; customer segment
- [x] Smoke checks for every new endpoint, including tenant isolation

**Phase 4 progress (22 Dec 2026):**
- Steps 1–3 are done: the decisions are recorded (`4d0d711`), Vitest is set up (`c64ca29`), and migration `0003` is in (`2568f5e`).
- Migration `0003` is applied to dev.
- Step 4 is done: the pure engine modules (`segments`, `model`, `probability`, `priority`, `allocation`) are in `src/server/engine/`.
- Step 5 is done: 39 Vitest tests cover the 5.5 list.
- Step 6 is done: `scoring.service.ts` updates the probability inside the create, import, contact, payment and allocation transactions and re-ranks after commit. `POST /api/engine/recompute`, `npm run engine:recompute` and `GET /api/cases/:id/score` are in.
- Step 7 is done: `POST /api/cases/:id/allocate` (`auto`, `override`, `unassign`), `POST /api/allocations/batch` and `GET /api/cases/:id/allocation` are in. `PATCH` and create no longer take `priority` or `dcaAgencyId`. Agencies take `maxActiveCases` and `specializations`; customers take `segment`.
- Step 8 is done: the seed adds Northstar Collections and 250 historical cases, then runs a full recompute. It is applied to dev and is idempotent.
- `npm run smoke` covers every new endpoint, including tenant isolation.
- Stop 2 is approved. The six demo cases now have due dates, so the engine uses real ageing.
- Steps 9–10 are done (UI):
  - Case detail: a "Recovery outlook" card (probability, the similar-cases starting point, each adjustment in plain words with its points and log-odds, and what sets the priority); an admin-only "Why this DCA?" panel; Allocate / Re-allocate with auto, override with a reason, or unassign.
  - `GET /api/cases/:id/allocation` also returns a read-only `preview` (live score table and the recommended agency) for an open case.
  - Cases page: the allocation dialog with the score preview and a required reason; "Auto-allocate unassigned" and "Auto-allocate selected" with a results dialog; engine probability and priority with score replace `aiProbability`; Create Case no longer asks for an agency or priority.
  - Dashboard and AI Insights use the engine probability; cases not scored yet are left out.
  - DCA profile: case cap and specializations (admin edits, others read). The CSV import and template take a `segment` column for new customers; the template leaves out the ignored `priority` column.
- Stop 3: the browser check passed for admin, DCA manager and DCA agent.
- Fixes from the browser check:
  - Active lists (Cases, Dashboard, SLA Monitoring, AI Insights) show only active cases, via `GET /api/cases?active=true`. The engine and Completed Cases keep the history.
  - The Cases list sorts by priority score by default.
  - Completed Cases shows the latest 10 with server-side paging.
  - The list row and the selected-case panel update as soon as a change returns.
- Phase 4 is done: `v0.6.0`.

### Phases 5 and 6: SLA, automation, dashboards and governance — `v0.7.0` (one release)

Branch `feat/v0.7-sla-dashboards`. Decisions: section 6, "SLA, automation and governance decisions (v0.7.0)".

Phase 5, SLA and automation:
- [x] `sla_policies` per priority (admin-editable); computed ageing and SLA status
- [x] Show the computed (due-date) ageing and SLA status everywhere, as the engine does, and drop the stored `aging_days`, `time_remaining` and `sla_status` (also `sla_deadline` and the unused `ai_*` columns)
- [x] Daily Vercel Cron route, secured with `CRON_SECRET`, that raises alerts and runs rules; `POST /api/sla/run` and `npm run sla:run`; `vercel.json` with one daily cron entry
- [x] Automation rules table, a dropdown-based rule builder and the 4 seeded rules
- [x] In-app notifications with a bell and unread count
- [x] Toast-only buttons on SLA Monitoring and DCA Performance wired to real endpoints (escalate, extend SLA, pause/flag agency, targets) or removed

Phase 6, dashboards and governance:
- [x] Enterprise and DCA dashboards from real scoped queries, with the section 8 KPIs
- [x] DCA scorecards, monthly snapshots into `dca_performance_metrics`
- [x] Prediction accuracy panel (no data leakage in the seeded history); "AI Insights" renamed "Recovery Insights"
- [x] Audit log viewer with filters and CSV export (admin)

Also in this release:
- [x] Login role tab enforced: a role mismatch is rejected without a session, with a clear message; smoke checks for every tab and role
- [x] Login copy: "AI-driven control" becomes "Data-driven control"
- [x] Every new table and endpoint scoped and covered in `npm run smoke`

**v0.7.0 progress (22 Dec 2026):**
- Step 0 is done: the plan is updated (`5ffb552`).
- Step 1 is done: migration `0004` (additive) is in (`08db608`) and applied to dev.
  - All 256 cases are kept and the backfills are filled in.
  - The 4 policies and 4 rules exist for the enterprise.
- Step 2 (all APIs) is done: migrations `0005` and `0006` are applied to dev and `npm run smoke` passes (765 checks).
  - First SLA job run on dev: 5 open cases checked; 1 at-risk warning (DCA-2026-005) and 1 breach (DCA-2026-003, already escalated; admin and DCA Manager notified). Rule 1 escalated DCA-2026-005 and notified its manager. Rules 2–4 changed nothing. No agency was flagged: 30-day compliance was Ridgeview 80% (10 cases), Partner 73.7% (18), Northstar 76.9% (13). 2 alerts and 3 notifications in all; 36 snapshot rows.
  - A second run created no alerts, notifications or changes.
- Step 3 (UI) is done (23 Dec 2026). The browser check passed for admin, DCA manager and DCA agent (access and behaviour).
  - Notification bell, Automation (rule builder, SLA policies, run now) and the Audit Log viewer.
  - SLA Monitoring, DCA Performance, Dashboard and Recovery Insights: every button calls the API or is removed.
  - Dashboard: section 8 KPIs, 12-month trend, ageing buckets, cost of collection. Recovery Insights: the accuracy panel (admin).
  - Case list: a "Review" filter for the DCA Manager (rule 2).
- Fixes after the browser check:
  - Dashboard outstanding and expected recovery count open cases only.
  - Delta badges appear only against a real previous value; the decorative sparklines are removed.
  - The banner reads "N SLA breaches · ₹X outstanding on breached cases".
  - One formatter (`src/lib/format.ts`: ₹ with K/L/Cr, percentages to 1 decimal) is used on every page.
  - The header shows role labels. The seeded manager is "Partner Manager".
  - Cost of collection is hidden from agents, and empty charts say so.
- Released as `v0.7.0`.

### Phase 7: Interface polish — `v0.8.0`

Branch `feat/v0.8-interface`. No behaviour or API changes: `npm run smoke` must still pass.

- [x] Design tokens (colour, radius, type) in `globals.css` from `docs/design/DESIGN.md`; fonts through `next/font` (Source Serif 4, IBM Plex Sans, IBM Plex Mono for case numbers)
- [x] Existing shadcn/ui components restyled to the tokens; no new UI libraries
- [x] App shell (sidebar and header) as in the reference screens; role-based nav unchanged
- [x] Login page as the Login screen (split layout, "R" monogram, role tabs, mismatch alert); the 80-frame login animation and everything only it used removed
- [x] Every page restyled: Dashboard, Cases, Case detail, allocation dialog, Recovery Insights, SLA Monitoring, DCA Performance, Collaboration, Automation, Audit Log, notifications
- [x] Prototype styling removed: saturated blues, gradients, glows, emoji in UI text, decorative badges
- [x] Loading skeletons, empty states and error states with Retry on every list and chart
- [x] Mobile layout for the DCA portal (sidebar collapses, tables scroll, touch targets ≥ 44px); admin and manager pages do not overflow at phone width
- [x] Unused prototype components and the `framer-motion` and `next-themes` packages removed
- [x] Phone layout (360–430px) on every page for all three roles: no page-level horizontal scroll; KPI tiles in two columns; main lists (Cases, the dashboard priority queue, SLA cases, Agencies, Automation rules, Audit log, notifications) as stacked cards below 640px; secondary toolbar actions in a "More" menu; dialogs and sheets full width with stacked actions; the header bell and account menu stay pinned right and opening a menu, sheet or dialog shifts nothing; page titles and descriptions use the full width. Desktop (≥1024px) unchanged
- [x] `npm run mobile-check`: Playwright (devDependency, Chromium only) signs in as each role, opens every page it may see plus a case detail and the main dialogs at 390×844, fails on page-level horizontal overflow or when opening the account menu or the bell moves the header or changes the page width, and saves screenshots to the git-ignored `mobile-check/` folder

Design decisions (v0.8.0, 23 Dec 2026):
- Design direction **"Private Bank"**: deep green `#0F2A22` sidebar, cream `#F6F2E9` canvas, warm white `#FFFDF8` panels, gold `#B08A3E` accent used sparingly (gold text on light backgrounds uses `#7E5F22`), serif headings and figures, sans-serif UI text.
- **Light theme only.** Dark mode is out of scope.
- Logo: the rising-arc icon in a gold-outlined square, with "RecoverIQ" in serif.
- `docs/design/DESIGN.md` is the spec. `docs/design/screens/*.html` are the reference layouts (Login, Dashboard, Cases, Case detail, Allocation dialog). Pages without a screen use the same components.
- Nav labels in sentence case, as in the screens; "DCA Performance" is labelled "Agencies". Routes are unchanged.
- The header search field is removed until a real search exists. No search is added in this phase.
- "Forgot password?" is a text button that shows "Ask your enterprise admin to reset your password." There is no reset flow.
- Controls with nothing behind them are removed, not restyled: on Collaboration the "Post update" box, "Upload document", the generated shared-documents list (file names made from case numbers, random sizes) and the "Enterprise view / Agency view" switch, which only changed the label of the removed box; on Agencies the recovery-funnel agency selector, which filtered nothing. Nothing replaces them in this phase.
- Released as `v0.8.0`.

#### v0.8.1: desktop layout fix

Branch `fix/v0.8.1-desktop`. Desktop (laptop widths, 1366px and wider) first; the phone layout must not regress (`npm run mobile-check` passes). No API changes: `npm run smoke` must still pass.

- [x] Main content fluid with a wide, centred max-width: no blank strip on the right at any width; sidebar exactly as in the design screens
- [x] Tables fit their card at 1366px and wider with no horizontal scrollbar: names, IDs, amounts and pills on one line; secondary text one muted line, truncated with a title tooltip; status as a compact workflow tag (changed from the side panel or a row menu, not a dropdown in every row); row actions in a row menu where they do not fit
- [x] Cases: the side panel is sticky under the header and the table card fills the row; cards side by side align at top and bottom
- [x] One amount format per context: compact (₹2.4L) in tables and tiles, full rupees without paise (₹2,40,000) in detail panels
- [x] Date filters use the existing popover and calendar components, styled with the tokens (no new libraries)
- [x] Every page checked at desktop widths: Dashboard, Cases, Case detail and the allocation dialog, Recovery insights, SLA monitoring, Agencies (views and sheets), Collaboration, Automation (rule builder, SLA policies), Audit log, notifications, Login; app pages compared with `docs/design/screens` at 1440×900
- [x] `npm run layout-check`: Playwright signs in as each role and opens every page it may see, a case detail and the main dialogs and sheets at 1366×768, 1536×864 and 1920×1080; fails on page-level horizontal scroll, an element sticking out of its card, a table with a horizontal scrollbar, wrapping in table cells, a blank strip on the right of the content, and cards side by side with different heights; saves screenshots to the git-ignored `layout-check/` folder
- Released as `v0.8.1`.

No styling changes before Phase 7; until then the current visual style stays.

### Phase 8: Finish — `v1.0.0`

Branch `feat/v1.0-finish`. Showcase quality, no extra features.

- [x] Ingestion API: admin section (Automation page, Integrations tab) to create and revoke API keys; a key is shown once, stored hashed (SHA-256) and scoped to the enterprise
- [x] `POST /api/v1/ingest/cases` with an API key: bulk create or update (at most 500 accounts), zod validation, idempotent on `external_account_id`, a result per account, one import batch (`source: api`) and audit rows; new cases are scored and ranked as in the CSV import
- [x] "Reset demo data" (admin only, confirm dialog): restores the demo enterprise to its seeded state and resets the demo passwords from `DEMO_PASSWORD`; audit-logged; safe to run repeatedly
- [x] Smoke checks for the ingestion endpoint, key handling and the reset
- [x] README: what it does, architecture diagram (Mermaid), stack, three roles, key flows (allocation, SLA and escalation, audit), the engine described as statistical scoring (not ML), API example with curl, local setup, scripts, versions, live link; desktop and phone screenshots from the Playwright setup in `docs/screenshots`
- [x] Migrations and env vars on Supabase and Vercel (release steps; done by the maintainer)

Phase 8 decisions (23 Dec 2026):
- **Demo video removed from scope.**
- API keys are a table (`api_keys`), not a column on `organizations`: an enterprise can hold several keys, each named, listed by prefix and revoked on its own. The unused `organizations.api_key_hash` column is dropped.
- Keys are `riq_` + 32 random bytes (base64url). High-entropy keys are hashed with SHA-256 (not bcrypt), so a request is checked with one indexed lookup. Requests send `Authorization: Bearer <key>`. A revoked or unknown key gets 401.
- Ingestion acts for the admin who created the key: the import batch and audit rows name that admin and the key ("via API key …").
- An account with a known `external_account_id` updates its case only while the case is open (amounts, due date, notes; the overdue amount may not go below what is paid). A final case, a duplicate ID in the same request, or an invalid row is rejected with reasons; the other rows still go through. Results: `created`, `updated`, `unchanged`, `rejected`.
- Reset demo data: the demo enterprise's cases, customers, imports, archive, notifications and audit rows are deleted, SLA policies, the four seeded rules and the seeded agencies' settings are restored, agencies added in the app are removed, then the demo seed runs again and the engine recomputes, all under one lock. Passwords are set as `npm run db:seed` sets them: `ADMIN_PASSWORD` and `DCA_PASSWORD` for those two accounts when set, `DEMO_PASSWORD` (required) for everyone else and as the fallback; other users' sessions are revoked. Active API keys and monthly agency snapshots (rewritten by the daily job) are kept; revoked keys are removed with the audit log that mentions them. One audit row records the reset.
- Released as `v1.0.0`.

#### v1.0.1: open live demo

Branch `fix/v1.0.1-open-demo`. The live demo is open to anyone with the README's logins and is reset every day.

- [x] README "Demo logins": the live link and the demo logins with their passwords; a note that the demo resets every day
- [x] Daily cron (`/api/cron/daily`): after the SLA job, the demo reset runs, so the live demo starts each day from the seeded state; under 60 s, safe to run twice
- [x] No demo or password hint on the login page or anywhere in the app

Decisions (v1.0.1, 24 Dec 2026):
- The reset runs after the SLA job, so each day starts from the seeded state with no alerts yet, and a visitor can still run the SLA job and watch alerts fire (demo flow, step 6).
- The cron skips the reset, and says so in its response, when `DEMO_PASSWORD` is not set (a deployment that is not the demo). With no signed-in admin, the scheduled reset is recorded as a system action ("daily cron"), removes all API keys (visitors' keys must not pile up to the cap of 10), and signs every demo user out.
- With public admin access, a visitor can rename an agency, which renames its organization. The reset now finds the seeded DCA organizations through their seeded users, not by name, and restores the agency and organization names before it seeds.
- Live passwords come from Vercel: `ADMIN_PASSWORD`, `DCA_PASSWORD` and `DEMO_PASSWORD` set to the README's values; the next reset applies them.
- Timing: from a local machine (about 180 ms per database round trip) the SLA job and the reset together take about 62 s, almost all of it waiting on round trips. A Vercel function is much closer to the database (Supabase eu-west-1), so the same work takes well under 60 s there. The route keeps `maxDuration = 300` as a margin and reports `seconds` in its response. Two overlapping calls: the second gets 409 from the SLA job's lock and changes nothing; a second call after the first ends on the same seeded state.

Released as `v1.0.1`.

## 8. KPIs

| KPI | Formula | Outcome it tracks |
| --- | --- | --- |
| Recovery rate | amount recovered ÷ amount allocated, per month | Recovery efficiency |
| Average ageing of open cases | mean days since due date | Reduced overdue ageing |
| Escalation rate | escalated cases ÷ open cases | Reduced escalations |
| SLA compliance | cases meeting first-contact and resolution SLAs ÷ cases due | SOP and SLA enforcement |
| Time to first contact | median hours from allocation to first logged contact | Faster feedback loops |
| Prediction calibration | predicted vs actual recovery rate per probability band | Recovery predictability |
| Cost of collection | commission paid ÷ amount recovered, per DCA | Data-driven decisions |
| Audit coverage | writes with an audit row ÷ all writes (target 100%) | Governance and compliance |

### Demo flow (end of Phase 8)

1. Admin uploads a 50-row CSV; the import report shows rejected rows and why.
2. The priority queue reorders; open a case and show its probability explanation.
3. "Auto-allocate all"; open "Why this DCA?"; override another case with a reason.
4. DCA Manager sees only their cases and assigns one to an agent.
5. Agent logs a "promise to pay" call and a partial payment; the probability rises.
6. Run the SLA job from the admin panel; an alert fires and a rule escalates a case.
7. Dashboard, DCA scorecard and audit log entries for every step.

## 9. Deployment

- Supabase: pooled connection string for the app, direct one for migrations. The free tier pauses after about a week of inactivity; restore it from the dashboard if the app suddenly can't log in.
- Vercel: env vars (`DATABASE_URL`, `AUTH_SECRET`, `CRON_SECRET`), `vercel.json` with one daily cron entry.
- Demo logins for all three roles in the README; a "Reset demo data" action for admins (`DEMO_PASSWORD` set on Vercel).

## 10. Removed or out of scope

- Removed: fake chatbot, fake refresh buttons, toast-only actions, random probabilities, Orchids tooling, unused packages, duplicated images.
- Renamed: "AI Insights" becomes "Recovery Insights", showing real engine output and the accuracy panel.
- Out of scope: real payment gateway, SMS or calling integrations, a trained ML model, a separate backend service.
- Decided: three roles (Enterprise Admin, DCA Manager, DCA Agent), so every case has a named owner inside the agency.
