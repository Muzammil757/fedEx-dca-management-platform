# Changelog

All notable changes to this project are listed here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/).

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

[0.2.0]: https://github.com/Muzammil757/fedEx-dca-management-platform/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/Muzammil757/fedEx-dca-management-platform/releases/tag/v0.1.0
