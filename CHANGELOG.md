# Changelog

All notable changes to this project are listed here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/).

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

[0.3.0]: https://github.com/Muzammil757/fedEx-dca-management-platform/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/Muzammil757/fedEx-dca-management-platform/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/Muzammil757/fedEx-dca-management-platform/releases/tag/v0.1.0
