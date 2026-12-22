# Changelog

All notable changes to this project are listed here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/).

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

[0.6.0]: https://github.com/Muzammil757/fedEx-dca-management-platform/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/Muzammil757/fedEx-dca-management-platform/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/Muzammil757/fedEx-dca-management-platform/compare/v0.3.2...v0.4.0
[0.3.2]: https://github.com/Muzammil757/fedEx-dca-management-platform/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/Muzammil757/fedEx-dca-management-platform/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/Muzammil757/fedEx-dca-management-platform/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/Muzammil757/fedEx-dca-management-platform/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/Muzammil757/fedEx-dca-management-platform/releases/tag/v0.1.0
