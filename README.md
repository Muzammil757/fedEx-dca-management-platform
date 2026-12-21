# FedEx DCA Management Platform

Live Demo: https://fed-ex-dca-managment.vercel.app

## Demo Accounts

The platform has three roles. `npm run db:seed` creates one enterprise (FedEx) and two collection agencies, each with a manager and agents:

| Role | What it sees | Login | Password |
|---|---|---|---|
| Enterprise admin | Every case, customer and agency; manages agencies and allocation | `ADMIN_EMAIL` (`admin@yourcompany.com` by default) | `ADMIN_PASSWORD` |
| DCA manager | Every case allocated to its own agency | `DCA_EMAIL` (`dca@partner.com`, Partner Collection Agency) or `manager@ridgeview.example` (Ridgeview Recovery Partners) | `DCA_PASSWORD`, or `DEMO_PASSWORD` for Ridgeview |
| DCA agent | Only the cases assigned to it; no DCA Performance page | `agent1@partner.example`, `agent2@partner.example` or `agent@ridgeview.example` | `DEMO_PASSWORD` |

Passwords are set from your `.env.local` when you seed; none are published here. The demo agents and the second agency are listed in [src/lib/db/demo-accounts.json](src/lib/db/demo-accounts.json). Ask the maintainer for the live demo's passwords.

## Overview
A full-stack debt collection management platform developed for the FedEx Smart Hackathon (Top 15 Finalist, IIT Madras). The platform enables case allocation, SLA monitoring, DCA performance tracking, analytics, and collaboration workflows.

## Screenshots

### Dashboard
![Dashboard](screenshots/dashboard.png)

### Case Allocation
![Case Allocation](screenshots/case-allocation.png)

### SLA Monitoring
![SLA Monitoring](screenshots/sla-monitoring.png)

## Features
- Role-based Authentication (Admin & DCA)
- Case Creation & Management
- DCA Allocation
- SLA Monitoring & Alerts
- Performance Analytics
- Activity Logs & Audit Trail
- Payment Tracking

## Tech Stack
- Next.js
- TypeScript
- PostgreSQL
- Supabase
- Drizzle ORM
- Tailwind CSS
- Vercel


## Achievement
 Top 15 Finalist – FedEx Smart Hackathon, Shaastra IIT Madras

## Run Locally

Requires Node.js 20+ and a PostgreSQL database (a free Supabase project works).

```bash
npm install
cp .env.example .env.local      # then fill in the variables below
npm run db:migrate              # apply the migrations in drizzle/
npm run db:seed                 # enterprise, two agencies, managers and agents
npm run db:seed-demo            # sample customers and cases
npm run dev                     # http://localhost:3000
```

### Environment variables

| Variable | Used for |
|---|---|
| `DATABASE_URL` | Pooled Postgres connection the app uses (Supabase port 6543) |
| `DIRECT_URL` | Direct connection for migrations (port 5432) |
| `AUTH_SECRET` | Signs the role cookie (HMAC-SHA256). Required, at least 32 characters: without it the server logs an error at startup and sign-in fails. Generate one with `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"` and use a different value in every environment |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | Enterprise admin created by `db:seed` |
| `DCA_EMAIL`, `DCA_PASSWORD`, `DCA_NAME`, `DCA_AGENCY_NAME` | Manager and name of the first agency |
| `DEMO_PASSWORD` | Password for the demo agents and the second agency's users |
| `NEXT_PUBLIC_APP_URL` | Public URL of the app |

The seeds are idempotent: running them again adds only what is missing and never changes an existing user's password.

### Checks

```bash
npm run check                   # typecheck, lint and build
npm run smoke                   # HTTP smoke and tenant-isolation tests against a running server
```

## Versioning

Releases are tagged with [semantic versions](https://semver.org) and listed in [CHANGELOG.md](CHANGELOG.md).
`v0.1.0` is the original hackathon prototype; each rebuild phase adds a minor version until `v1.0.0`.

## Author
Mohammed Muzammil
