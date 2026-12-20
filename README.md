# FedEx DCA Management Platform

Live Demo: https://fed-ex-dca-managment.vercel.app

## Demo Credentials

### Admin Access
Email: admin@yourcompany.com
Password: AdminSecure123!

### DCA Access
Email: dca@partner.com
Password: DcaSecure456!

> These are demo accounts provided for evaluation and testing purposes.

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
cp .env.example .env.local      # then set DATABASE_URL
npm run db:push                 # create tables from src/lib/db/schema.ts
npm run db:seed                 # admin + DCA users and one agency
npm run db:seed-demo            # sample customers and cases
npm run dev                     # http://localhost:3000
```

Useful checks: `npm run typecheck`, `npm run lint`, `npm run build`.

## Versioning

Releases are tagged with [semantic versions](https://semver.org) and listed in [CHANGELOG.md](CHANGELOG.md).
`v0.1.0` is the original hackathon prototype; each rebuild phase adds a minor version until `v1.0.0`.

## Author
Mohammed Muzammil
