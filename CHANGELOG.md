# Changelog

All notable changes to this project are listed here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.0.1] - 2026-12-24

The live demo is open: the README publishes the demo logins, and the demo data resets itself every day.

### Changed
- README "Demo logins" lists the live demo link and its logins, and notes the daily reset. The login page and the app show no demo or password hints.
- The daily cron (`/api/cron/daily`) runs the demo reset after the SLA job when `DEMO_PASSWORD` is set, and reports the reset and the total `seconds`. Elsewhere it reports the reset as skipped. The scheduled reset is logged as the system actor "daily cron", removes all API keys and signs every user out.

### Fixed
- The demo reset now finds the seeded agencies through their seeded users and restores their agency and organization names, so an agency renamed in the app no longer breaks the reset.

### Deployment
- Set `ADMIN_PASSWORD=admin@123`, `DCA_PASSWORD=manager@123` and `DEMO_PASSWORD=agent@123` on Vercel and redeploy. They take effect at the next reset (daily at 05:00 UTC, or Automation → Integrations → Reset demo data). No migration is needed.

## [1.0.0] - 2026-12-24

Phase 8, finish: enterprise systems can push overdue accounts through an API, admins can reset the demo to its seeded state, and the README describes the platform as built. The demo video is out of scope.

### Added
- **Ingestion API**, `POST /api/v1/ingest/cases`, authenticated with `Authorization: Bearer <key>`:
  - takes up to 500 accounts per request, each with the CSV import's fields and rules plus `external_account_id`;
  - idempotent on that ID: a new ID creates an unassigned case, a known one updates its open case (amounts, due date, notes) or reports it unchanged, and final cases are never changed;
  - returns a summary and one result per account (`created`, `updated`, `unchanged`, `rejected` with reasons); invalid accounts and duplicate IDs in a request are rejected without failing the others;
  - runs each request in one transaction with an import batch (`source: api`) and audit rows, which name the admin who created the key and the key itself; new and changed cases are scored and re-ranked as in the CSV import.
- **API keys** on Automation → Integrations (admin), backed by `GET/POST /api/api-keys` and `DELETE /api/api-keys/:id`:
  - `riq_` keys, shown once with a copy button and stored only as a SHA-256 hash;
  - listed by name and prefix with creator, last use and status; revocable with a confirm step;
  - at most 10 active keys per enterprise; creation and revocation are audited.
- **Reset demo data** on Automation → Integrations (admin of the demo enterprise, confirm dialog), `POST /api/demo/reset`:
  - deletes the enterprise's cases, customers, imports, archive, notifications and audit log;
  - restores the SLA policies, the four default rules and the seeded agencies, and removes agencies added in the app;
  - sets the demo passwords as `npm run db:seed` does (`DEMO_PASSWORD` required), signs every other user out and runs the demo seed again, all in one transaction under an advisory lock, so it is safe to repeat;
  - records one audit row, then recomputes the engine. Active API keys and monthly agency snapshots are kept; revoked keys are removed. It takes about half a minute.
- Audit log filters for the new actions (`ingest`, `revoke`, `demo_reset`) and entities (`api_key`, `demo_data`).
- `npm run screenshots`: Playwright captures the README screenshots (1440×900 and a 390×844 phone view) into `docs/screenshots/`.
- Smoke checks for API keys, ingestion and the reset. `npm run smoke` now ends on the freshly reset demo data.

### Changed
- The README is rewritten. It covers what the platform does, the three roles, a Mermaid architecture diagram, the allocation, SLA and audit flows, the engine (statistical scoring, not ML), an API example with curl, local setup, scripts and versions, with new screenshots in `docs/screenshots/`.
- The body of `npm run db:seed-demo` moved to `src/lib/db/demo-data.ts`, which takes the database or an open transaction so the reset can reuse it. Its per-row queries are batched: against Supabase the seed takes about half a minute instead of two. The data and its idempotence are unchanged.
- The CSV import's customer matching and new-case values are shared helpers, also used by the ingestion API.

### Removed
- `organizations.api_key_hash` (never used; keys live in `api_keys`).
- The prototype screenshots in `screenshots/`, replaced by `docs/screenshots/`.

### Database
- Migration `0007_api_keys_ingestion`: new table `api_keys`; `cases.external_account_id` with a unique index per enterprise; drops `organizations.api_key_hash`.

### Deployment
- Set `DEMO_PASSWORD` (at least 8 characters) in Vercel for Reset demo data. Optionally set `ADMIN_PASSWORD` and `DCA_PASSWORD` too, so those two accounts get their own passwords after a reset.

## [0.8.1] - 2026-12-23

Desktop layout fix for laptop and wide screens (1366px and wider). The phone layout is unchanged and `npm run mobile-check` still passes; no API changes.

### Added
- `npm run layout-check`: Playwright signs in as each role and opens every page it may see, a case detail, the main dialogs, sheets and tabs, the notifications panel and the login page at 1366×768, 1536×864 and 1920×1080. It fails on page-level horizontal scroll, an element sticking out of its card, a table with a horizontal scrollbar, wrapping in table cells, a blank strip right of the content, cards side by side that do not end together, and a sidebar item touching the edge. Screenshots go to the git-ignored `layout-check/` folder.
- Date filters (dashboard queue, audit log) open the existing calendar in a popover instead of the unstyled native date input.
- Row menus for table actions that do not fit in the row.

### Changed
- Main content uses the available width, up to a centred 1680px, instead of stopping at 1280px with a blank strip on the right.
- Tables fit their card at 1366px and wider with no horizontal scrollbar: names, IDs, amounts and pills stay on one line; secondary text is one muted line, truncated with a title tooltip.
  - Dashboard priority queue: case (with SLA), customer, outstanding, recovery and priority, as in the design screen; the row actions (Best DCA, Allocate, negotiation, legal review, escalate) are in a row menu.
  - Cases: status is a compact tag, changed from the side panel (same allowed transitions as the removed per-row dropdown); days overdue sit under the case ID instead of an Age column; ten cases per page.
  - Agencies matrix, SLA monitoring cases and audit log descriptions truncate instead of wrapping; the audit log's expanded row shows the full description.
- Cards side by side end together: the Cases table and side panel, case detail columns, Agencies matrix and side column. The Cases side panel and the Collaboration participants are sticky under the header.
- Amounts: compact (₹2.4L) in tables and tiles, full rupees without paise (₹2,40,000) in detail panels.
- Dates and times use one format on every page (23 Dec 2026, 9:44 pm).
- Dashboard KPI tiles in three columns, six in one row from 1440px; metric labels stay on one line; the escalation radar's labels are no longer cut off.
- Case detail: Allocate or Re-allocate sits in the same row as the status buttons.
- Source Serif 4 is loaded with its optical-size axis, as in the design screens, so large headings use the narrower display cut.

### Fixed
- Allocation dialog padding was doubled on wider screens, which truncated agency names.



Phase 7, interface polish: the "Private Bank" design from `docs/design/DESIGN.md` on every page, a phone layout for all three roles, and controls with nothing behind them removed. No behaviour or API changes; `npm run smoke` passes unchanged.

### Added
- Design tokens (colour, radius, type) in `globals.css` and fonts through `next/font`: Source Serif 4 for headings and figures, IBM Plex Sans for UI text, IBM Plex Mono for case numbers. Light theme only.
- Shared design components (page header, KPI tile, metric strip, panel, status pills and tags, chart styles) used on every page.
- App shell: deep-green sidebar with the RecoverIQ logo, header with the notifications bell and the account menu, and a navigation drawer on phones. Role-based navigation is unchanged.
- Phone layout (360–430px) for all three roles:
  - No page-level horizontal scroll.
  - KPI tiles in two columns.
  - Cases, the dashboard priority queue, SLA cases, Agencies and the audit log as stacked cards below 640px.
  - Secondary toolbar actions in a "More" menu.
  - Dialogs and sheets fit the screen; the allocation score table becomes cards.
  - The header bell and account menu stay pinned right, and opening a menu shifts nothing.
  - Desktop is unchanged.
- Touch targets of at least 44px for checkboxes, switches, menu items and tabs on touch screens.
- `npm run mobile-check`: Playwright (devDependency, Chromium only) signs in as each role, opens every page it may see plus a case detail and the main dialogs at 390×844, and fails on page-level horizontal overflow, on dialogs that do not fit, or when opening the account menu or the bell moves the header. Screenshots go to the git-ignored `mobile-check/` folder; `--desktop` takes 1440px screenshots.
- Loading skeletons, empty states and error states with Retry on every list and chart.

### Changed
- Every page restyled: Login, Dashboard, Cases, Case detail, the allocation dialog, Recovery insights, SLA monitoring, Agencies, Collaboration, Automation (with the rule builder and SLA policies), Audit log, notifications and the error page.
- Login is a split-screen page with role tabs and a mismatch alert; "Forgot password?" says to ask the enterprise admin.
- Nav labels are in sentence case; "DCA Performance" is labelled "Agencies". Routes are unchanged.
- The shadcn/ui components are restyled to the tokens; no new UI libraries.

### Fixed
- SLA monitoring: a real loading state instead of a fixed one-second loader, amounts in ₹ through the shared formatter, and the invented "+12%" figure removed. The stage cards filter by stage.

### Removed
- The 80-frame login animation and everything only it used.
- Prototype styling: saturated blues, gradients, glows, emoji in UI text and decorative badges.
- The header search field, until a real search exists.
- Seven unused prototype components and the `framer-motion` and `next-themes` packages.
- Collaboration: the "Post update" box and "Upload document" button (neither did anything), and the shared-documents list, which was generated from case numbers with random file sizes.
- Collaboration: the "Enterprise view / Agency view" switch, which only changed the label of the removed update box.
- Agencies: the agency selector on the recovery funnel, which did not filter it.

## [0.7.0] - 2026-12-23

Phases 5 and 6, one release: SLA policies and a daily SLA and automation job, in-app notifications, dashboards and scorecards from real scoped queries, a leakage-free prediction accuracy panel, and an admin audit log viewer (PLAN sections 2, 6, 7 and 8).

### Added
- SLA:
  - `sla_policies` per priority, editable by the admin: first-contact and resolve windows, the at-risk point, alerts, escalate on breach, and who is notified.
  - Ageing and SLA status are computed (from the due date and the enterprise's policy for the case's priority) everywhere, as the engine does.
  - Routes: `GET /api/sla-policies`, `PUT /api/sla-policies/:priority`, `GET /api/sla-alerts`, `POST /api/sla-alerts/:id/read`, and `POST /api/cases/:id/sla-extension` (admin, with a reason).
- Daily job:
  - Raises at-risk and breach alerts once each, escalates and notifies on breach when the policy says so, runs the automation rules, and rebuilds 12 months of `dca_performance_metrics` snapshots.
  - It runs under an advisory lock, one transaction per enterprise, and is idempotent: a second run creates nothing. Each run writes an `sla_run` audit row.
  - Triggers: `GET /api/cron/daily` (Vercel Cron, daily at 05:00 UTC in `vercel.json`, secured with `CRON_SECRET`), `POST /api/sla/run` (admin) and `npm run sla:run`.
- Automation rules (`automation_rules`):
  - `GET/POST /api/automation-rules` and `PATCH/DELETE /api/automation-rules/:id` (admin).
  - A dropdown rule builder on the new Automation page, with "Run SLA job now" and the SLA policies editor.
  - 4 seeded rules:
    1. No contact for 72 hours on a high-priority case: escalate and notify the DCA Manager.
    2. Three failed contacts in a row: put the case on the agency's review list.
    3. Agency SLA compliance below 70% over 30 days (at least 10 finished cases): flag the agency, which stops new auto-allocations to it.
    4. Payment plan with no payment for 30 days: move it back to negotiating and alert the assigned agent.
- Notifications (`notifications`):
  - `GET /api/notifications`, `POST /api/notifications/:id/read` and `POST /api/notifications/read-all`.
  - A header bell with the unread count; clicking a notification opens its case. Marking as read is a user's own inbox state and is not audited.
- Dashboards:
  - The enterprise and DCA dashboards show the section 8 KPIs from scoped queries: 12-month recovery rate, average ageing of open cases, escalation rate, 30-day SLA compliance, median first contact, cost of collection and audit coverage.
  - They also show a 12-month trend and ageing buckets.
- Scorecards: `GET /api/dca-agencies/scorecards` and `GET /api/dca-agencies/:id/scorecard` (admin, and a DCA manager for their own agency), shown on DCA Performance.
- Prediction accuracy (`GET /api/engine/accuracy`, admin): predicted vs actual recovery by band and the Brier score, shown on Recovery Insights.
  - Each final case is scored with the probability recorded at its first allocation.
  - Predictions made when fewer than 20 cases had finished are left out (cold start). On dev: 232 cases, 44 left out, Brier score 0.2164.
- Audit log viewer (`/audit-log`, admin): filters by action, record type, record id and dates, paging, expandable rows.
  - `GET /api/activity-logs/export` returns CSV (at most 10,000 rows, formula-safe) and records its own `export` audit row.
- Case list: a "Review" filter for DCA managers, for automation rule 2's review list.
- `src/lib/format.ts`: one formatter for rupees (₹ with K, L and Cr) and one-decimal percentages, with unit tests.
- Seed:
  - `db:seed-demo` aligns the demo cases' SLA timestamps once (marked by an audit row) and adds "demo seed" audit rows for seeded payments, contacts and notes.
  - `db:seed` renames an existing seeded user once if the seed's display name changed.
- Migrations:
  - `0004_sla_automation` (additive): new tables, SLA and review columns on `cases`, and new snapshot and alert columns.
  - `0005_metrics_enterprise`: snapshots scoped to an enterprise, with a backfill.
  - `0006_drop_stored_sla`: drops the stored columns.
- 72 unit tests. `npm run smoke` adds isolation checks for every new endpoint and checks each login tab against each role.

### Changed
- The login role tab is enforced. Signing in on another role's tab is refused with 403 `role_mismatch` and a message naming the right tab, and no session is created.
- Login copy: "AI-driven control" is now "Data-driven control". "AI Insights" is renamed "Recovery Insights" (the URL stays `/ai-insights`).
- SLA Monitoring, DCA Performance, the Dashboard and Recovery Insights: every button calls a real endpoint or has been removed. The removed controls are:
  - pause and resume, reminders and contact on SLA Monitoring;
  - reallocate, deadlines, sharing and notes on DCA Performance;
  - bookmarks, snooze, dismiss, "apply strategy" and the placeholder suggestions on Recovery Insights.
- Dashboard:
  - "Outstanding" and "Expected Recoveries" count open cases only: overdue minus paid, and that times the recovery probability.
  - Delta badges appear only where a real previous value exists (this month's payments vs last month's).
  - The banner reports SLA breaches and the outstanding on the breached cases.
  - Cost of collection is hidden from DCA agents.
  - Charts with nothing to draw show an empty state.
- DCA Performance shows rupees (it showed rupee amounts as "$…M") and no invented deltas or sparklines.
- Percentages are shown to one decimal everywhere.
- The header shows role labels: Enterprise Admin, DCA Manager, DCA Agent.
- The seeded partner manager is named "Partner Manager" (it was "DCA Agent").
- `/automation` and `/audit-log` are admin-only pages.

### Removed
- Stored `cases.aging_days`, `time_remaining`, `sla_status`, `sla_deadline`, `ai_probability`, `ai_next_action` and `ai_est_resolution` (migration 0006). `PATCH /api/cases/:id` with `slaStatus` now returns 400.

### Upgrade note
- New environment variable `CRON_SECRET` (a long random string), set in Vercel for the daily cron.
- Apply 0004 and 0005, deploy, then apply 0006. The old code still reads the columns that 0006 drops.
- Then run `npm run db:seed` and `npm run db:seed-demo` once, and `npm run sla:run`.

## [0.6.0] - 2026-12-22

Phase 4: engine. Each open case gets a recovery probability and a priority score, and cases are allocated to the best-fit agency. Every allocation records the engine's score table, so the audit shows why a case went where it did (PLAN section 5).

### Added
- Pure engine modules in `src/server/engine/` (no database access): segments, the smoothed model, probability, priority and allocation. 39 Vitest tests (`npm test`, also run by `npm run check`).
- Recovery probability: segment base rate (amount band × ageing band × risk, smoothed with α = 10), adjusted in log-odds for credit score, recent promises to pay and failed contacts in a row, clamped to [1%, 99%]. `GET /api/cases/:id/score` explains it, for anyone who can see the case.
- Priority score: the percentile of probability × outstanding × urgency among the enterprise's open cases. The label follows from it: 90+ critical, 70+ high, 30+ medium, else low.
- Recompute on case creation, import, contact, payment and allocation. A re-rank runs after commit under a per-enterprise advisory lock. A full recompute is available as `POST /api/engine/recompute` (admin) and `npm run engine:recompute` (runs against the database directly).
- Allocation:
  - `POST /api/cases/:id/allocate` with `auto`, `override` (with a required reason) or `unassign` (with a reason).
  - `POST /api/allocations/batch` allocates all, or the given, unassigned cases by priority in one transaction.
  - Fit = 45% recovery rate + 25% SLA compliance + 15% specialization match + 15% free capacity.
  - Only active agencies under their case cap are eligible. Overriding to a paused or terminated agency returns 409.
- `GET /api/cases/:id/allocation` ("Why this DCA?", admin only): stored decisions with each agency's scores, and a live preview for an open case.
- UI:
  - Case detail has a "Recovery outlook" card that explains each adjustment in plain words, with points and log-odds.
  - Admins also see a "Why this DCA?" panel and an Allocate / Re-allocate dialog with the score preview.
  - Cases page: allocation dialog, "Auto-allocate unassigned" and "Auto-allocate selected" with a results dialog, and the priority score next to its label.
  - DCA profile: case cap and specializations (admins edit, others read).
- Migration `drizzle/0003_engine.sql`: `dca_agencies.max_active_cases` and `specializations` (backfilled from `specialization`), `customers.segment`, `cases.recovery_probability` and `priority_score`, and the `allocation_decisions` table.
- Seed: a third agency (Northstar Collections), customer segments, agency caps and specializations, due dates for the demo cases, and 250 historical cases (`HIST-0001`–`HIST-0250`) for the model. It ends with a full recompute and is safe to rerun.
- `GET /api/cases?active=true` leaves out closed and written-off cases. `GET /api/cases/archive` takes `page` and `pageSize` (default 10, max 100) and returns the total.
- The CSV import and template take a `segment` column for new customers.
- `npm run smoke`: 651 checks, including isolation checks for every new endpoint.

### Changed
- `POST` and `PATCH /api/cases` no longer take `priority` (the engine computes it) or `dcaAgencyId` (use the allocate endpoint). Both return 400 with a hint. New cases start unassigned. The CSV `priority` column is ignored, with a note in the import report.
- The engine's probability and priority replace the seeded and random `aiProbability` on the Cases, Dashboard and AI Insights pages. Cases not scored yet are left out of probability figures. `cases.ai_probability` stays in the table but is no longer used.
- Active lists show only active cases (not closed or written off): Cases, Dashboard, SLA Monitoring, AI Insights and DCA Performance. The dashboard's SLA, priority and ageing counts use active cases. Totals, recovery figures and the engine still use the history.
- The Cases list sorts by priority score, highest first, by default. "Completed Cases" shows the latest 10 with paging.
- After a status change, contact, payment or allocation, the list row and the selected-case panel update at once. Overlapping background refreshes can no longer bring back an older status.

### Upgrade note
- Run `npm run db:migrate` (applies 0003; additive), then `npm run engine:recompute` so existing open cases get a probability and priority. No new environment variables.

## [0.5.0] - 2026-12-21

Phase 3: case lifecycle. Cases move through the SOP workflow from PLAN section 6, enforced on the server, with notes, contact attempts, payments, agent assignment and CSV import.

### Added
- Status workflow (`src/lib/workflow/case-workflow.ts`), shared by the server and the UI. `POST /api/cases/:id/status` changes status under a row lock.
  - A move the workflow does not allow returns 409 `invalid_transition`; a role that may not make the move gets 403; a missing required reason gets 400.
  - Resolving by hand is admin-only and needs a reason. So do write-off and reopening.
  - Closing writes the case to `completed_cases_archive` and sets `closed_at`.
- Case detail page `/cases/:id`:
  - Header with customer, agency, agent, the overdue, paid and outstanding amounts, a status badge and only the actions the user's role allows.
  - Timeline, Notes, Contacts and Payments tabs.
- Notes: `GET/POST /api/cases/:id/notes`. Private notes are written and read by admins only.
- Contact attempts: `GET/POST /api/cases/:id/contacts`, logged by the case's agency (its manager or the assigned agent). The first reached contact moves an `allocated` case to `contacted`.
- Case timeline: `GET /api/cases/:id/timeline` merges activity, notes, contacts and payments.
- Payments: `GET/POST /api/cases/:id/payments`.
  - The payment row, the case's paid amount, the activity row and any automatic resolution are written in one transaction, under a row lock.
  - Paying more than the outstanding amount returns 409 with `outstanding`.
  - A case resolves automatically when fully paid.
- Agent assignment: `GET /api/agents` and `PUT /api/cases/:id/assignee`. A DCA manager assigns their agency's open cases to their own agents.
- CSV import (admin): `POST /api/cases/import` and `GET /api/import-batches`.
  - The RFC 4180 parser handles quoted commas, escaped quotes, CRLF, a UTF-8 BOM and trailing empty lines.
  - Limits are 1 MB and 500 rows. Valid rows are imported in one transaction and customers are matched by email.
  - Each upload returns a per-row report and is recorded in `import_batches`.
  - The Cases page has an Import CSV dialog with a template download.
- `GET /api/cases/archive` feeds the Cases page "Completed Cases" list.
- Migration `drizzle/0002_case_lifecycle.sql`: `contact_attempts`, `import_batches`, enums `contact_channel`, `contact_outcome` and `import_source`, and `cases.closed_at`. Cases that were already closed get `closed_at` from their last update.
- The demo seed adds contact attempts and notes (including one admin-only private note) to the demo cases. Rerunning it is safe.
- `npm run smoke`: 420 checks, including:
  - every transition rule (409/403/400);
  - overpayment, concurrent payments and auto-resolve;
  - close and archive;
  - agent assignment;
  - a CSV edge-case fixture;
  - isolation checks for every new endpoint across all five DCA users.

### Changed
- `PATCH /api/cases/:id` no longer accepts `status`, `paidAmount` or other derived fields (400 with a hint). Use the status and payments endpoints. DCA users may change only `notes` and `nextFollowUp`.
- Cases page:
  - The status dropdown offers only the transitions the user may make, including for `unassigned` cases.
  - "Selected Case Details" shows the selected case.
  - "Completed Cases" shows archived cases instead of sample data.
  - Create Case, Import CSV and Allocate are admin-only.
- The dashboard, SLA monitoring, DCA performance and AI insights pages hide actions the role cannot perform, instead of letting them fail. Allocation, legal action, SLA changes, resolving and agency management are admin-only; escalation is for admins and DCA managers.
- Deleting a case also removes its archive row.

### Upgrade note
- Run `npm run db:migrate` (applies 0002) before or during the deploy. The migration only adds objects, so 0.4.0 keeps working while it runs. No new environment variables.

## [0.4.0] - 2026-12-21

Phase 2: tenancy and roles. Each DCA user now receives only its own tenant's data.

### Added
- `organizations` table (`enterprise` or `dca`) and the `user_role` enum with three roles: `enterprise_admin`, `dca_manager` and `dca_agent`. Users, agencies, customers, cases, activity logs and the case archive carry their organization; cases also carry `assigned_agent_id`.
- Migration `drizzle/0001_tenancy_orgs_roles.sql`, which converts existing data: it creates the FedEx enterprise and one DCA organization per agency, turns `admin` into `enterprise_admin` and `dca` into `dca_manager`, and fills every new column before making it NOT NULL. A pre-check stops it with a clear message (and changes nothing) if a DCA user has no agency or a role is unknown.
- `scoped(user)` (`src/server/repositories/scope.ts`): every repository query on tenant data goes through it. An admin sees its enterprise, a manager its agency, an agent only the cases assigned to it. Customers, nested cases and activity rows are scoped through the same rules.
- Signed role cookie `auth_role` (HMAC-SHA256 with Web Crypto, keyed by the new `AUTH_SECRET`). Middleware checks it on every page and sends tampered, expired or missing cookies to `/login`. `/dca-performance` is closed to agents, who are sent to `/cases`; the sidebar hides links a role cannot open.
- Seeds: one enterprise and two agencies (Partner Collection Agency, Ridgeview Recovery Partners), each with a manager and agents (`src/lib/db/demo-accounts.json`, password `DEMO_PASSWORD`). Both seeds can be run again safely and never print passwords.
- `npm run smoke` tenant-isolation suite: logs in as all five DCA users and checks their cases, customers, agencies, dashboard and activity against the admin's view; every other tenant's row returns 404.

### Changed
- `/api/app-data` is replaced by scoped endpoints that the pages now load in parallel: `/api/cases`, `/api/customers`, `/api/dca-agencies`, `/api/activity-logs` and `/api/dashboard`. DCA users may now read agencies and activity (scoped); agency and customer writes remain admin-only.
- A case that belongs to another tenant returns 404 instead of 403. 403 remains for role and field rules.
- Re-allocating a case to another agency clears its assigned agent.
- Activity rows record the actor's organization and, for enterprise data, the owning enterprise.
- The login page persona buttons fill in the email only.

### Fixed
- The app no longer stays on "Loading..." when the session check fails. A 401 goes to `/login`; any other failure shows an error screen with Retry and Sign out.
- Sign out clears both auth cookies even when the database cannot be reached.

### Security
- Real passwords removed from `README.md` and `.env.example` (placeholders only). They are still in the git history, so the live demo passwords should be changed.

### Upgrade note
- Set `AUTH_SECRET` (32+ characters, a new value per environment) and `DEMO_PASSWORD` before deploying, then run `npm run db:migrate` and `npm run db:seed`.
- Everyone has to sign in again: sessions from before 0.4.0 have no role cookie.

## [0.3.2] - 2026-12-20

Security patch release before Phase 2. No behaviour changes in the app.

### Security
- Upgraded `drizzle-orm` from 0.44.7 to 0.45.4, which fixes the `sql.identifier()` / `sql.as()` escaping advisory (SQL injection, fixed in 0.45.2). The 0.45 release notes needed no code changes here.
- `npm audit` goes from 7 findings to 6 (1 high, 5 moderate). For runtime dependencies (`--omit=dev`) 2 remain: `next` 15.x bundles `postcss` 8.4.31, and npm offers a fix only through Next 16. The other 4 are old `esbuild` that `drizzle-kit` pulls in through `@esbuild-kit/*`, and only local tooling uses it.

### Changed
- `drizzle-kit` (0.31.11) moved to `devDependencies`; it is only used for migrations. `db:generate` reports no schema changes.
- `npm run check` (`scripts/check.mjs`): typecheck, lint and build from a clean `.next`, stopping at the first failure.
- `npm run smoke` (`scripts/smoke.mjs`): HTTP smoke test of both portals against a running server (`npm run smoke -- <baseUrl>`, default `http://localhost:3000`). Credentials come from `.env.local`; it deletes the case it creates.

## [0.3.1] - 2026-12-20

Security patch release. No behaviour changes.

### Security
- Upgraded `next` from 15.3.6 to 15.5.31 (Next.js security update of 2025-12-11) and `eslint-config-next` to 15.5.31.
- Applied the in-range `npm audit fix` updates (no `--force`, no major version changes), including `zod` 4.6.7, `drizzle-kit` 0.31.11, `sharp` 0.35.6, `cross-spawn`, `minimatch`, `picomatch`, `js-yaml`, `flatted`, `nanoid` and `semver`. `npm audit` goes from 20 findings (1 critical) to 7 (2 high, 5 moderate).

### Known issues
- `drizzle-orm` 0.44.7 has an advisory for SQL identifier escaping, fixed in 0.45.2. The app builds no SQL identifiers from input. The upgrade crosses a 0.x minor, so it is left for a separate change.
- `next` 15.x bundles `postcss` 8.4.31, and npm offers a fix only through Next 16.
- `drizzle-kit` (dev tool) pulls in old `esbuild` through `@esbuild-kit/*`. That only affects the local dev tooling.

## [0.3.0] - 2026-12-20

Phase 1: foundations. API responses the pages read are unchanged.

### Added
- Backend layers: routes in `src/app/api` call services in `src/server/services` (business rules, transactions, audit log), which call repositories in `src/server/repositories` (Drizzle queries).
- zod validation for every request body, query string and `[id]` parameter (`src/server/validation`).
- `AppError` with an HTTP status and code; one `toErrorResponse()` maps errors to JSON. Error bodies keep the `error` message and add `code` (and `details` for invalid input).
- `withAuth(roles, handler)` for API routes; every route now uses it, or `withErrors` for login and logout.
- `src/middleware.ts`: pages redirect to `/login?next=…` without a session cookie, and `/login` redirects to `/` with one. After login the user returns to the `?next=` page.
- Postgres enums `case_status`, `case_stage`, `case_priority`, `agency_status`, and the first Drizzle migration (`drizzle/0000_init_with_enums.sql`), which now defines the database.

### Changed
- One spelling for status values: `allocated` (was `active`), `legal_review` (was `legal`), `payment_plan`, `written_off`; stages use underscores; agency status is `active | paused | flagged | terminated`.
- Every write and its `activity_logs` row commit in one transaction.
- Malformed input returns 400 and unknown ids return 404, instead of 500 errors or empty lists.
- Migrations run over `DIRECT_URL`; the app keeps the pooled `DATABASE_URL` with prepared statements disabled.
- A rejected session cookie is cleared on the 401 response.

### Fixed
- Status counts and filters that never matched because of mixed spellings (dashboard written-off count, cases page status badges).
- The SLA page showed every case as "Initial Contact".

### Removed
- `src/lib/auth/index.ts` and `src/lib/db/activity-logger.ts`, replaced by the auth and audit services; unused auth helpers.
- Stale `@libsql` entries in `package-lock.json`.

### Upgrade note
- Existing databases built with `db:push` cannot take the first migration. Start from an empty database: `npm run db:migrate`, then `db:seed` and `db:seed-demo`.

## [0.2.0] - 2026-12-20

Phase 0: clean-up. No feature behaviour changes.

### Removed
- Placeholder AI chatbot on the AI Insights page (hard-coded replies).
- Orchids builder tooling: third-party scripts loaded on every page, the visual-edits loader, the iframe error reporter and `.orchids/`.
- Duplicate copy of the login animation frames (`hero.png/`, about 11 MB) and `bun.lock`.
- 42 unused npm packages and the unused Supabase JS client.
- Duplicate `use-mobile` hook, unused `use-api` hook, duplicate `seed-data.ts` script.
- `database/schema.sql` and `docs/BACKEND_SETUP.md`, which had drifted from the Drizzle schema and the real setup.

### Fixed
- Type errors in the case allocation dialog (DCA ids are UUID strings).
- ESLint crashed before checking any file; it now runs and passes.

### Changed
- Builds now fail on type or lint errors (`ignoreBuildErrors` and `ignoreDuringBuilds` removed).
- Added `npm run typecheck`; README has correct local setup steps.

## [0.1.0] - 2026-02

Hackathon prototype as submitted to the FedEx SMART Hackathon (Top 15 finalist, IIT Madras).

[Unreleased]: https://github.com/Muzammil757/fedEx-dca-management-platform/compare/v1.0.1...HEAD
[1.0.1]: https://github.com/Muzammil757/fedEx-dca-management-platform/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/Muzammil757/fedEx-dca-management-platform/compare/v0.8.1...v1.0.0
[0.8.1]: https://github.com/Muzammil757/fedEx-dca-management-platform/compare/v0.8.0...v0.8.1
[0.8.0]: https://github.com/Muzammil757/fedEx-dca-management-platform/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/Muzammil757/fedEx-dca-management-platform/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/Muzammil757/fedEx-dca-management-platform/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/Muzammil757/fedEx-dca-management-platform/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/Muzammil757/fedEx-dca-management-platform/compare/v0.3.2...v0.4.0
[0.3.2]: https://github.com/Muzammil757/fedEx-dca-management-platform/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/Muzammil757/fedEx-dca-management-platform/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/Muzammil757/fedEx-dca-management-platform/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/Muzammil757/fedEx-dca-management-platform/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/Muzammil757/fedEx-dca-management-platform/releases/tag/v0.1.0
