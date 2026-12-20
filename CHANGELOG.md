# Changelog

All notable changes to this project are listed here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/).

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

[0.3.2]: https://github.com/Muzammil757/fedEx-dca-management-platform/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/Muzammil757/fedEx-dca-management-platform/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/Muzammil757/fedEx-dca-management-platform/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/Muzammil757/fedEx-dca-management-platform/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/Muzammil757/fedEx-dca-management-platform/releases/tag/v0.1.0
