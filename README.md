# RecoverIQ: DCA management platform

A multi-tenant platform where an enterprise (FedEx in the demo) hands overdue accounts to external debt collection agencies (DCAs), enforces SOP workflows and SLAs on them, and tracks what is recovered.

**Live demo:** https://fed-ex-dca-managment.vercel.app

![Enterprise dashboard](docs/screenshots/dashboard.png)

## What it does

- **Case intake.** Single cases, CSV batches with a row-by-row import report, and an API that enterprise systems push accounts to.
- **Scoring and prioritization.** Every open case gets a recovery probability and a 0–100 priority score, with a plain-language explanation of both.
- **Best-fit allocation.** One case or every unassigned case goes to the agency with the best fit score, within each agency's capacity. Every decision stores its full score table. An admin override needs a reason.
- **Enforced workflow.** A strict status machine (unassigned → allocated → contacted → negotiating → payment plan → resolved → closed, with escalation, legal review and write-off). It is checked on the server for every role.
- **SLAs and automation.** Per-priority SLA policies, a daily job that raises alerts and escalates breaches, and admin-built "if X then Y" rules.
- **Collaboration.** Notes, contact attempts with outcomes, payments (a fully paid case resolves itself), agent assignment and in-app notifications.
- **Dashboards and governance.** Enterprise and agency dashboards, agency scorecards, a prediction accuracy panel, and an audit log with filters and CSV export.

## Three roles

| Role | Sees | Can do |
|---|---|---|
| **Enterprise admin** | Every case, customer and agency of its enterprise | Import, allocate and override, set SLA policies and rules, run the SLA job, read the audit log, manage API keys, reset the demo |
| **DCA manager** | Only the cases allocated to its agency | Work cases, assign them to its agents, see its agency's scorecard |
| **DCA agent** | Only the cases assigned to it | Log contacts and payments, add notes, move its cases through the workflow |

Tenancy is enforced on the server. Every repository query goes through `scoped(user)`, and another tenant's record returns 404. `npm run smoke` signs in as each user and checks this.

More screens: [login](docs/screenshots/login.png) · [cases](docs/screenshots/cases.png) · [a DCA manager's cases](docs/screenshots/manager-cases.png) · [SLA monitoring](docs/screenshots/sla-monitoring.png) · [agencies](docs/screenshots/agencies.png) · [audit log](docs/screenshots/audit-log.png)

## Architecture

```mermaid
flowchart LR
  subgraph Clients
    A[Enterprise portal]
    D[DCA portal]
    S[Enterprise system<br/>API key]
    C[Vercel Cron<br/>daily, secret]
  end
  A & D --> M[middleware.ts<br/>session + role guard on pages]
  M --> R
  S --> R
  C --> R
  subgraph Next.js on Vercel
    R[API routes<br/>zod validation, typed errors]
    R --> SV[Services<br/>workflow rules, transactions, audit log]
    SV --> E[Engine<br/>probability, priority, best fit<br/>pure TypeScript, no DB]
    SV --> RP[Repositories<br/>Drizzle, every query org-scoped]
  end
  RP --> DB[(PostgreSQL<br/>Supabase)]
```

Routes handle HTTP only. Services own business rules, transactions and the audit row for every write. The engine is pure functions over plain data and the current time, so it is unit-tested without a database.

## Key flows

**Allocation.** Imported or ingested cases start unassigned and are scored at once. "Auto-allocate" scores every active agency under its case cap and picks the highest:

```
fit = 0.45 · agency recovery rate in the case's segment
    + 0.25 · agency SLA compliance
    + 0.15 · specialization match (consumer / commercial)
    + 0.15 · spare capacity
```

Batch allocation takes cases by priority, highest first, and updates agency load as it goes. It runs in one transaction with the rows locked. "Why this DCA?" on a case shows the stored score table next to the choice.

![Allocation dialog](docs/screenshots/allocation.png)

**SLA and escalation.** Each priority has a first-contact window and a resolve window. SLA status (on track, at risk, breached, met) is computed from dates and never stored. The daily job (Vercel Cron, 05:00 UTC, or "Run SLA job now") does four things:
- Raises an alert when a case becomes at risk or breached.
- Escalates breached cases where the policy says so, and notifies the configured roles.
- Runs the automation rules. Four are seeded:
  - no contact for 72 hours on a high-priority case: escalate and notify the manager;
  - three failed contacts in a row: flag the case for review;
  - agency SLA compliance below 70%: flag the agency, which stops new auto-allocations to it;
  - a missed instalment on a payment plan: back to negotiating.
- Writes monthly agency snapshots.

**Audit.** Every write goes through a service that records who, when, the old and new values, and the enterprise the data belongs to. This covers logins, status changes, allocations with their score tables, overrides with their reasons, payments, imports, API ingestion, key creation and revocation, and the demo reset. Admins filter the log and export it as CSV. Seeded records have audit rows too, so audit coverage stays at 100%.

![Case detail](docs/screenshots/case-detail.png)

## The engine: statistical scoring, not machine learning

There is no trained model and no ML library. The engine (`src/server/engine/`) is a transparent statistical score you can read in one sitting.

- **Recovery probability.** The historical recovery rate of the case's segment (amount band × ageing band × customer risk). It is smoothed toward the overall rate so small segments don't swing (`(recovered + 10 · p_global) / (n + 10)`). Hand-set log-odds adjustments are then applied for credit score, recent promises to pay and consecutive failed contacts, and the result is clamped to 1–99%. The case page lists each adjustment in percentage points.
- **Priority.** `probability × outstanding amount × urgency`, where urgency grows with ageing and with SLA risk. It is ranked as a percentile among open cases: ≥ 90 critical, ≥ 70 high, ≥ 30 medium, else low.
- **Honest limits.** The weights are hand-set, not learned. On demo data the history is 250 generated cases with built-in patterns. The **prediction accuracy panel** (Recovery insights) checks the scores against outcomes: for final cases it compares predicted and actual recovery per probability band, scoring each case only from cases that were final before it was allocated, so there is no leakage.

## Ingestion API

Enterprise systems (a billing system, an RPA bot) push overdue accounts with an API key. An admin creates keys on **Automation → Integrations**. A key is shown once and stored only as a SHA-256 hash. Keys can be revoked at any time.

![Integrations tab](docs/screenshots/integrations.png)

```bash
curl -X POST https://fed-ex-dca-managment.vercel.app/api/v1/ingest/cases \
  -H "Authorization: Bearer $RECOVERIQ_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "accounts": [
      {
        "external_account_id": "SAP-100245",
        "customer_name": "Kiran Traders",
        "customer_email": "accounts@kirantraders.example",
        "segment": "commercial",
        "original_amount": 185000,
        "overdue_amount": 142500.50,
        "due_date": "2026-10-15",
        "notes": "Invoice INV-7781, 70 days overdue"
      }
    ]
  }'
```

```json
{
  "success": true,
  "batchId": "4f0c…",
  "summary": { "received": 1, "created": 1, "updated": 0, "unchanged": 0, "rejected": 0 },
  "results": [
    { "index": 0, "externalAccountId": "SAP-100245", "status": "created", "caseId": "9b1e…", "caseNumber": "DCA-2026-…" }
  ]
}
```

- **Fields.** Each account has the same fields and rules as a CSV import row, plus `external_account_id`:
  - required: `customer_name`, `original_amount`, `overdue_amount`;
  - optional: `customer_email`, `customer_phone`, `city`, `state`, `risk_level`, `segment`, `due_date` (`YYYY-MM-DD`), `notes`.
  - Amounts may be numbers or numeric strings. Unknown fields are rejected.
- **Idempotent on `external_account_id`.**
  - A new ID creates an unassigned case. The customer is matched by email, as in the CSV import.
  - A known ID updates its open case (amounts, due date, notes), or reports `unchanged`.
  - A closed case is never changed.
- **Per-account results.** Invalid accounts and duplicate IDs within one request are `rejected` with their reasons. The other accounts still go through.
- **One transaction per request.** Each request is a single transaction with an import batch (`source: api`, listed in the import history) and audit rows. The audit names the admin who created the key and the key itself.
- **Limits and errors.** At most 500 accounts or 1 MB per request. A missing, unknown or revoked key gets `401`.

## Demo logins

Try it at **https://fed-ex-dca-managment.vercel.app** with any of these:

| Role | Email | Password |
|---|---|---|
| Enterprise admin (FedEx) | `admin@yourcompany.com` | `admin@123` |
| DCA manager, Partner Collection Agency | `dca@partner.com` | `manager@123` |
| DCA agent, Partner Collection Agency | `agent1@partner.example` | `agent@123` |
| Other agents | `agent2@partner.example`, `agent@ridgeview.example` | `agent@123` |
| Other DCA managers | `manager@ridgeview.example` (Ridgeview Recovery Partners), `manager@northstar.example` (Northstar Collections) | `agent@123` |

The live demo is shared, so other visitors may have changed the data. **It resets automatically every day** at 05:00 UTC, right after the daily SLA job, and everyone is signed out then.

Locally, `npm run db:seed` creates the same enterprise and three agencies, and the passwords come from your environment: `ADMIN_PASSWORD` for the admin, `DCA_PASSWORD` for the first manager and `DEMO_PASSWORD` for everyone else.

**Reset demo data** (Automation → Integrations, admin only, with a confirm step) puts the demo enterprise back to its seeded state:
- cases, customers, imports, notifications and the audit log are replaced by the seed;
- SLA policies, default rules and agencies are restored, including agency names, and agencies added in the app are removed;
- passwords are set as the seed sets them, and every other user is signed out.

Active API keys are kept (revoked ones go with the old audit log). It runs in one locked transaction, takes about half a minute, and is safe to run repeatedly. The reset itself is the first row of the new audit log.

The daily cron (`/api/cron/daily`) runs the same reset after the SLA job on any deployment where `DEMO_PASSWORD` is set. That scheduled run is logged as "daily cron", removes all API keys and signs everyone out.

![Agent on a phone](docs/screenshots/agent-phone.png)

## Tech stack

| | |
|---|---|
| App | Next.js 15 (App Router), React 19, TypeScript |
| Data | PostgreSQL on Supabase, Drizzle ORM and migrations |
| Validation | zod on every request body and query string |
| Auth | bcrypt passwords, database sessions (revocable), HMAC-signed role cookie for the page guard |
| UI | Tailwind CSS v4, shadcn/ui (Radix), Recharts, lucide icons |
| Hosting | Vercel, with Vercel Cron for the daily SLA job |
| Tests | Vitest (engine and rules), HTTP smoke and isolation tests, Playwright layout checks at desktop and phone widths |

## Run locally

Requires Node.js 20+ and a PostgreSQL database (a free Supabase project works).

```bash
npm install
cp .env.example .env.local      # then fill in the variables below
npm run db:migrate              # apply the migrations in drizzle/
npm run db:seed                 # enterprise, three agencies, managers and agents
npm run db:seed-demo            # demo cases, 250 historical cases, engine recompute
npm run dev                     # http://localhost:3000
```

| Variable | Used for |
|---|---|
| `DATABASE_URL` | Pooled Postgres connection the app uses (Supabase port 6543) |
| `DIRECT_URL` | Direct connection for migrations and scripts (port 5432) |
| `AUTH_SECRET` | Signs the role cookie (HMAC-SHA256); at least 32 characters, different in every environment. Generate one with `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"` |
| `CRON_SECRET` | Bearer secret Vercel Cron sends to `/api/cron/daily` |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | Enterprise admin created by `db:seed` |
| `DCA_EMAIL`, `DCA_PASSWORD`, `DCA_NAME`, `DCA_AGENCY_NAME` | Manager and name of the first agency |
| `DEMO_PASSWORD` | The other demo users. Also required by Reset demo data (at least 8 characters), which uses it for every account whose own variable is not set. When set, the daily cron also resets the demo data |
| `NEXT_PUBLIC_APP_URL` | Public URL of the app |

The seeds are idempotent: a second run adds only what is missing and never changes an existing user's password.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Dev server on http://localhost:3000 |
| `npm run build` / `npm start` | Production build and server |
| `npm run check` | Typecheck, lint, unit tests and build from a clean `.next` |
| `npm run typecheck` / `npm run lint` / `npm test` | One check each |
| `npm run smoke` | HTTP smoke and tenant-isolation tests against a running server; ends by resetting the demo data |
| `npm run layout-check` | Playwright at 1366, 1536 and 1920 px: overflow, wrapping, card alignment |
| `npm run mobile-check` | Playwright at 390 × 844 for all three roles |
| `npm run screenshots` | Captures the README screenshots into `docs/screenshots/` |
| `npm run db:generate` / `db:migrate` / `db:push` / `db:studio` | Drizzle migrations from `src/lib/db/schema.ts` |
| `npm run db:seed` / `db:seed-demo` | Organizations and users / demo and historical data |
| `npm run engine:recompute` | Recompute every open case's probability and priority |
| `npm run sla:run` | Run the daily SLA and automation job once |

## Versions

Every release is tagged and described in [CHANGELOG.md](CHANGELOG.md). The scope and decisions behind each phase are in [docs/PLAN.md](docs/PLAN.md), and the visual design in [docs/design/DESIGN.md](docs/design/DESIGN.md).

| Version | Release |
|---|---|
| `v1.0.1` | Open live demo: published demo logins, daily automatic reset |
| `v1.0.0` | Ingestion API with enterprise API keys, Reset demo data, this README |
| `v0.8.1` | Desktop layout fix for laptop and wide screens |
| `v0.8.0` | Interface polish: the "Private Bank" design, phone layout for all roles |
| `v0.7.0` | SLA policies, daily SLA and automation job, notifications, dashboards, scorecards, accuracy panel, audit log |
| `v0.6.0` | Engine: recovery probability, priority score, best-fit and batch allocation |
| `v0.5.0` | Case lifecycle: enforced workflow, notes, contacts, payments, agent assignment, CSV import |
| `v0.4.0` | Tenancy and three roles, server-side isolation |
| `v0.3.0`–`v0.3.2` | Foundations (layered backend, typed errors, validation) and security patches |
| `v0.2.0` | Clean-up of the prototype |
| `v0.1.0` | Hackathon prototype (FedEx SMART Hackathon, Shaastra IIT Madras: top 15 finalist) |

## Author

Mohammed Muzammil
