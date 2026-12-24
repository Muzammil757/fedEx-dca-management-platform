/**
 * Historical cases for the engine (docs/PLAN.md 5.5): HIST-0001..HIST-0250,
 * closed or written off over the last 12 months, from a seeded random
 * generator, so every run produces the same data. Called by seed-demo.ts.
 *
 * Patterns the engine should find:
 *   - low risk, small, fresh debts recover more often than critical, large,
 *     old ones;
 *   - Partner (first agency) is good at consumer accounts, Ridgeview at
 *     commercial ones, Northstar at small consumer debts;
 *   - Ridgeview breaches its SLA more often than the others.
 * Recovered cases (closed, >= 80% paid) get a payment and an archive row;
 * partial settlements are closed with less than 80% paid; the rest are
 * written off. Idempotent: customers are matched by email, cases by case
 * number, and payments and archive rows are added only for new cases.
 *
 * v0.7.0 adds, also idempotently:
 *   - SLA facts (first contact, resolution, write-off date) that make the
 *     computed SLA status match each case's seeded outcome;
 *   - recent cases (HIST-0251 on, tagged "recent") so every agency has at
 *     least 10 cases finished in the last 30 days at about 80% compliance;
 *   - one allocation decision per history case, with the probability a
 *     model trained only on earlier final cases gave it (no leakage).
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import type { ExtractTablesWithRelations } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import type { PostgresJsQueryResultHKT } from "drizzle-orm/postgres-js";
import { buildModel, type HistoricalCase } from "@/server/engine/model";
import { predictRecovery } from "@/server/engine/probability";
import { daysBetween } from "@/server/engine/segments";
import {
  AGENCY_COMPLIANCE_MIN_CASES,
  AGENCY_COMPLIANCE_WINDOW_DAYS,
  DEFAULT_SLA_POLICIES,
  complianceBetween,
  computeSla,
  finishedAtOf,
  policyFor,
  type SlaCaseInput,
  type SlaPolicyInput,
  type SlaPriority,
} from "@/server/engine/sla";
import * as schema from "./schema";

// The database or an open transaction (seed scripts and the demo reset).
export type SeedDb = PgDatabase<PostgresJsQueryResultHKT, typeof schema, ExtractTablesWithRelations<typeof schema>>;
type Db = SeedDb;
type AgencyKey = "first" | "second" | "third";

export type HistoryContext = {
  enterpriseId: string;
  adminId: string;
  agencies: Record<AgencyKey, { id: string; name: string; managerId: string }>;
  now: Date;
};

const CASES = 250;
const CUSTOMERS = 100;
const DAY_MS = 24 * 60 * 60 * 1000;

// mulberry32: small, fast, deterministic.
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST = ["Aarav", "Diya", "Rohan", "Ishita", "Kabir", "Meera", "Nikhil", "Pooja", "Sameer", "Tanvi", "Varun", "Zoya", "Harsh", "Neha", "Karan", "Riya"];
const LAST = ["Agarwal", "Bose", "Chopra", "Desai", "Gupta", "Iyer", "Joshi", "Kapoor", "Menon", "Nair", "Pillai", "Rao", "Saxena", "Trivedi", "Verma", "Yadav"];
const COMPANIES = ["Traders", "Logistics", "Exports", "Retail", "Foods", "Textiles", "Motors", "Pharma"];
const CITIES: [string, string][] = [
  ["Mumbai", "Maharashtra"], ["Pune", "Maharashtra"], ["Bengaluru", "Karnataka"], ["Chennai", "Tamil Nadu"],
  ["Hyderabad", "Telangana"], ["Delhi", "Delhi"], ["Kolkata", "West Bengal"], ["Ahmedabad", "Gujarat"],
];
const METHODS = ["bank_transfer", "upi", "cheque", "card"] as const;

const logistic = (x: number) => 1 / (1 + Math.exp(-x));
const cents = (rupees: number) => Math.round(rupees * 100);
const money = (c: number) => (c / 100).toFixed(2);
const dateOnly = (d: Date) => d.toISOString().slice(0, 10);

type HistoryCustomer = schema.NewCustomer & { email: string };

function makeCustomers(random: () => number, enterpriseId: string, adminId: string): HistoryCustomer[] {
  return Array.from({ length: CUSTOMERS }, (_, i) => {
    const commercial = random() < 0.3;
    const first = FIRST[Math.floor(random() * FIRST.length)];
    const last = LAST[Math.floor(random() * LAST.length)];
    const credit = Math.round(480 + random() * 340);
    const noise = random() * 60 - 30;
    const riskLevel = credit + noise < 560 ? "critical" : credit + noise < 630 ? "high" : credit + noise < 710 ? "medium" : "low";
    const [city, state] = CITIES[Math.floor(random() * CITIES.length)];
    const n = String(i + 1).padStart(3, "0");
    return {
      enterpriseOrgId: enterpriseId,
      name: commercial ? `${last} ${COMPANIES[Math.floor(random() * COMPANIES.length)]}` : `${first} ${last}`,
      email: `hist-customer-${n}@example.test`,
      phone: `90000${String(10000 + i).slice(-5)}`,
      city,
      state,
      creditScore: credit,
      riskLevel,
      segment: commercial ? "commercial" : "consumer",
      notes: "Historical demo customer (engine training data).",
      createdBy: adminId,
    };
  });
}

const RISK_EFFECT: Record<string, number> = { low: 1.0, medium: 0.3, high: -0.5, critical: -1.2 };
const SLA_BREACH: Record<AgencyKey, number> = { first: 0.15, second: 0.3, third: 0.1 };

function agencyFor(random: () => number, segment: string): AgencyKey {
  const r = random();
  if (segment === "commercial") return r < 0.55 ? "second" : r < 0.9 ? "first" : "third";
  return r < 0.45 ? "first" : r < 0.85 ? "third" : "second";
}

function agencySkill(agency: AgencyKey, segment: string, overdueCents: number): number {
  if (agency === "first") return segment === "consumer" ? 0.3 : 0;
  if (agency === "second") return segment === "commercial" ? 0.7 : -0.4;
  return segment === "consumer" && overdueCents < cents(25000) ? 0.6 : -0.3;
}

type PlannedCase = {
  caseNumber: string;
  customerIndex: number;
  agency: AgencyKey;
  values: Omit<schema.NewCase, "enterpriseOrgId" | "customerId" | "dcaAgencyId" | "assignedBy">;
  paidCents: number;
  paymentAt: Date;
  method: (typeof METHODS)[number];
  // The seeded SLA outcome; the SLA timestamps are derived from it.
  breached: boolean;
};

// Recent cases added so the last 30 days look like a normal month.
type Overrides = { agency: AgencyKey; closedDaysAgo: number; breached: boolean };

// One case. The random draws always happen in the same order, so the 250
// planned cases are the same on every run and install; overrides replace a
// drawn value after the draw.
function planOne(
  random: () => number,
  customers: HistoryCustomer[],
  now: Date,
  caseNumber: string,
  overrides?: Overrides
): PlannedCase {
  const customerIndex = Math.floor(random() * customers.length);
  const customer = customers[customerIndex];
  const segment = customer.segment ?? "consumer";

  const bandRoll = random() + (segment === "commercial" ? 0.25 : 0);
  const overdueRupees =
    bandRoll < 0.4 ? 5000 + random() * 20000 : bandRoll < 0.85 ? 25000 + random() * 75000 : 100000 + random() * 400000;
  const overdueCents = cents(Math.round(overdueRupees / 10) * 10);
  const ageRoll = random();
  const ageing =
    ageRoll < 0.35 ? Math.floor(random() * 31) : ageRoll < 0.7 ? 31 + Math.floor(random() * 60)
      : ageRoll < 0.9 ? 91 + Math.floor(random() * 90) : 181 + Math.floor(random() * 220);
  const drawnAgency = agencyFor(random, segment);
  const agency = overrides?.agency ?? drawnAgency;

  const logit =
    0.4 +
    (RISK_EFFECT[customer.riskLevel ?? "medium"] ?? 0) +
    (overdueCents < cents(25000) ? 0.4 : overdueCents > cents(100000) ? -0.6 : 0) +
    (ageing <= 30 ? 0.6 : ageing <= 90 ? 0.1 : ageing <= 180 ? -0.5 : -1.1) +
    agencySkill(agency, segment, overdueCents);
  const recovered = random() < logistic(logit);

  const drawnClosedDays = 2 + random() * 360;
  const closedAt = new Date(now.getTime() - (overrides?.closedDaysAgo ?? drawnClosedDays) * DAY_MS);
  const drawnDuration = 10 + Math.floor(random() * 110);
  // A recent case that met its SLA finished within the 60-day window.
  const duration = overrides ? (overrides.breached ? drawnDuration : 10 + (drawnDuration % 45)) : drawnDuration;
  const assignedAt = new Date(closedAt.getTime() - duration * DAY_MS);
  const createdAt = new Date(assignedAt.getTime() - Math.floor(random() * 5) * DAY_MS);
  const dueDate = new Date(assignedAt.getTime() - ageing * DAY_MS);

  let status: "closed" | "written_off";
  let paidCents: number;
  if (recovered) {
    status = "closed";
    const share = random();
    paidCents = share > 0.6 ? overdueCents : Math.round(overdueCents * (0.8 + share / 3));
  } else if (random() < 0.35) {
    status = "closed";
    paidCents = Math.round(overdueCents * (0.2 + random() * 0.55));
  } else {
    status = "written_off";
    paidCents = random() < 0.3 ? 0 : Math.round(overdueCents * random() * 0.3);
  }
  const drawnBreached = random() < SLA_BREACH[agency] + (recovered ? 0 : 0.1);
  const breached = overrides?.breached ?? drawnBreached;
  const attempts = 1 + Math.floor(random() * 8);
  const originalCents = Math.round(overdueCents * (1 + random() * 0.3));
  const paymentAt = new Date(closedAt.getTime() - (1 + Math.floor(random() * 5)) * DAY_MS);
  const method = METHODS[Math.floor(random() * METHODS.length)];

  return {
    caseNumber,
    customerIndex,
    agency,
    paidCents,
    paymentAt,
    method,
    breached,
    values: {
      caseNumber,
      assignedAt,
      originalAmount: money(originalCents),
      overdueAmount: money(overdueCents),
      paidAmount: money(paidCents),
      status,
      priority: "medium",
      dueDate: dateOnly(dueDate),
      stage: status === "written_off" ? "legal_review" : paidCents >= overdueCents ? "negotiation" : "payment_plan",
      isEscalated: false,
      contactAttempts: attempts,
      lastContact: new Date(closedAt.getTime() - 3 * DAY_MS),
      closedAt: status === "closed" ? closedAt : null,
      notes: "Historical case (engine training data).",
      tags: overrides ? ["history", "recent"] : ["history"],
      createdAt,
      updatedAt: closedAt,
    },
  };
}

const caseNumberOf = (i: number) => `HIST-${String(i).padStart(4, "0")}`;

function planCases(random: () => number, customers: HistoryCustomer[], now: Date): PlannedCase[] {
  return Array.from({ length: CASES }, (_, i) => planOne(random, customers, now, caseNumberOf(i + 1)));
}

// ============================================
// SLA facts (v0.7.0): first contact, resolution and the write-off date,
// derived from the case's stored dates and its seeded outcome, so the
// computed SLA status (src/server/engine/sla.ts, medium policy: first
// contact within 72 hours, resolved within 60 days) matches `breached`.
// Deterministic per case number, so a re-run writes the same values.
// ============================================
const MEDIUM = DEFAULT_SLA_POLICIES.medium;
const HOUR_MS = 60 * 60 * 1000;

type StoredDates = { assignedAt: Date; closedAt: Date | null; updatedAt: Date | null; status: string; lastContact: Date | null };

function slaFactsFor(caseNumber: string, breached: boolean, stored: StoredDates) {
  const r = rng(hashOf(caseNumber));
  const assigned = stored.assignedAt.getTime();
  const finish = (stored.closedAt ?? stored.updatedAt ?? stored.assignedAt).getTime();
  const durationDays = (finish - assigned) / DAY_MS;
  const resolveDays = MEDIUM.resolveHours / 24;
  const at = (ms: number) => new Date(Math.min(ms, finish));

  let firstContact = assigned + (2 + r() * 60) * HOUR_MS;
  let end: number;
  if (!breached) {
    // Resolved shortly before it was closed, inside the window (a long-open
    // case was resolved in time and closed later).
    const inTime = assigned + (resolveDays - 2 - r() * 8) * DAY_MS;
    end = Math.min(finish - r() * Math.min(3, durationDays * 0.2) * DAY_MS, inTime);
  } else if (durationDays > resolveDays) {
    // Finished after the resolve window.
    end = finish;
  } else {
    // Finished in time, but the first contact came late.
    firstContact = assigned + (MEDIUM.firstContactHours + 8 + r() * 150) * HOUR_MS;
    end = finish;
  }
  const firstContactAt = at(firstContact);
  const endAt = at(Math.max(end, firstContactAt.getTime()));
  const lastContact = new Date(Math.max(stored.lastContact?.getTime() ?? 0, firstContactAt.getTime()));
  return stored.status === "written_off"
    ? { firstContactAt, resolvedAt: null, statusChangedAt: endAt, lastContact }
    : { firstContactAt, resolvedAt: endAt, statusChangedAt: stored.closedAt ?? endAt, lastContact };
}

function hashOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

// ============================================
// The last 30 days: each agency gets at least 10 cases finished in the
// window at about 80% SLA compliance (75–85%), so Rule 3 does not fire on
// seed data. Missing met or breached cases are added with the same
// recovery model; nothing is added once the window already looks right.
// ============================================
const WINDOW_DAYS = AGENCY_COMPLIANCE_WINDOW_DAYS;
const MIN_FINISHED = AGENCY_COMPLIANCE_MIN_CASES;
const TARGET = 0.8;

export function topUpCounts(finished: number, met: number): { met: number; breached: number } {
  const rate = finished > 0 ? met / finished : 0;
  if (finished >= MIN_FINISHED && rate >= 0.75 && rate <= 0.85) return { met: 0, breached: 0 };
  for (let total = Math.max(MIN_FINISHED, finished); total <= finished + 60; total += 1) {
    const addMet = Math.round(TARGET * total) - met;
    const addBreached = total - finished - addMet;
    if (addMet >= 0 && addBreached >= 0) return { met: addMet, breached: addBreached };
  }
  return { met: 0, breached: 0 };
}

type FinalRow = {
  id: string;
  caseNumber: string;
  status: string;
  priority: schema.CasePriority;
  dcaAgencyId: string | null;
  assignedAt: Date | null;
  firstContactAt: Date | null;
  resolvedAt: Date | null;
  closedAt: Date | null;
  statusChangedAt: Date | null;
  updatedAt: Date | null;
  slaExtensionHours: number;
  overdueAmount: string;
  paidAmount: string | null;
  dueDate: string | null;
  riskLevel: string | null;
  creditScore: number | null;
};

async function loadFinalCases(tx: Tx, enterpriseId: string): Promise<FinalRow[]> {
  return tx
    .select({
      id: schema.cases.id,
      caseNumber: schema.cases.caseNumber,
      status: schema.cases.status,
      priority: schema.cases.priority,
      dcaAgencyId: schema.cases.dcaAgencyId,
      assignedAt: schema.cases.assignedAt,
      firstContactAt: schema.cases.firstContactAt,
      resolvedAt: schema.cases.resolvedAt,
      closedAt: schema.cases.closedAt,
      statusChangedAt: schema.cases.statusChangedAt,
      updatedAt: schema.cases.updatedAt,
      slaExtensionHours: schema.cases.slaExtensionHours,
      overdueAmount: schema.cases.overdueAmount,
      paidAmount: schema.cases.paidAmount,
      dueDate: schema.cases.dueDate,
      riskLevel: schema.customers.riskLevel,
      creditScore: schema.customers.creditScore,
    })
    .from(schema.cases)
    .innerJoin(schema.customers, eq(schema.customers.id, schema.cases.customerId))
    .where(
      and(
        eq(schema.cases.enterpriseOrgId, enterpriseId),
        inArray(schema.cases.status, ["closed", "written_off"])
      )
    );
}

async function loadPolicies(tx: Tx, enterpriseId: string) {
  const rows = await tx.select().from(schema.slaPolicies).where(eq(schema.slaPolicies.enterpriseOrgId, enterpriseId));
  const map = new Map<SlaPriority, SlaPolicyInput>();
  for (const row of rows) {
    map.set(row.priority, {
      priority: row.priority,
      firstContactHours: row.firstContactHours,
      resolveHours: row.resolveHours,
      atRiskPercent: row.atRiskPercent,
    });
  }
  return map;
}

const slaInput = (row: FinalRow): SlaCaseInput => ({
  status: row.status,
  priority: row.priority,
  assignedAt: row.assignedAt,
  firstContactAt: row.firstContactAt,
  resolvedAt: row.resolvedAt,
  closedAt: row.closedAt,
  statusChangedAt: row.statusChangedAt,
  slaExtensionHours: row.slaExtensionHours,
});

// ============================================
// Allocation decisions for the history, without data leakage: each case's
// probability comes from a model trained only on cases that were final
// before that case was allocated, with the inputs it had at allocation
// (nothing paid yet, no contacts). The accuracy panel compares these with
// the actual outcomes.
// ============================================
function decisionsWithoutLeakage(rows: readonly FinalRow[], policies: Map<SlaPriority, SlaPolicyInput>) {
  const toHistory = (row: FinalRow): HistoricalCase & { finished: number } => {
    const input = slaInput(row);
    const allocatedAt = row.assignedAt ?? row.updatedAt ?? new Date(0);
    const finishedAt = finishedAtOf(input) ?? row.updatedAt ?? allocatedAt;
    return {
      status: row.status as HistoricalCase["status"],
      overdueCents: cents(Number(row.overdueAmount)),
      paidCents: cents(Number(row.paidAmount ?? 0)),
      ageingDays: row.dueDate ? daysBetween(row.dueDate, allocatedAt) : 0,
      riskLevel: row.riskLevel,
      agencyId: row.dcaAgencyId,
      slaBreached: computeSla(input, policyFor(policies, row.priority), finishedAt).status === "breached",
      finishedAt,
      finished: finishedAt.getTime(),
    };
  };
  const all = rows.map((row) => ({ row, hist: toHistory(row) }));
  return all
    .filter(({ row }) => row.caseNumber.startsWith("HIST-") && row.assignedAt)
    .map(({ row }) => {
      const allocatedAt = row.assignedAt!;
      const known = all.filter((o) => o.hist.finished < allocatedAt.getTime()).map((o) => o.hist);
      const model = buildModel(known, allocatedAt);
      const prediction = predictRecovery(model, {
        outstandingCents: cents(Number(row.overdueAmount)),
        ageingDays: row.dueDate ? daysBetween(row.dueDate, allocatedAt) : 0,
        riskLevel: row.riskLevel,
        creditScore: row.creditScore,
        promises: 0,
        failedStreak: 0,
      });
      return { row, probability: prediction.probability, trainedOn: known.length };
    });
}

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

async function insertPlanned(tx: Tx, ctx: HistoryContext, customers: HistoryCustomer[], idByEmail: Map<string, string>, planned: PlannedCase[]) {
  if (planned.length === 0) return { fresh: [] as PlannedCase[], payments: 0, archived: 0 };
  const inserted = await tx
    .insert(schema.cases)
    .values(
      planned.map((p) => ({
        ...p.values,
        enterpriseOrgId: ctx.enterpriseId,
        customerId: idByEmail.get(customers[p.customerIndex].email)!,
        dcaAgencyId: ctx.agencies[p.agency].id,
        assignedBy: ctx.adminId,
      }))
    )
    .onConflictDoNothing({ target: schema.cases.caseNumber })
    .returning({ id: schema.cases.id, caseNumber: schema.cases.caseNumber });
  const newIds = new Map(inserted.map((c) => [c.caseNumber, c.id]));
  const fresh = planned.filter((p) => newIds.has(p.caseNumber));

  const payments = fresh
    .filter((p) => p.paidCents > 0)
    .map((p) => ({
      caseId: newIds.get(p.caseNumber)!,
      amount: money(p.paidCents),
      paymentDate: p.paymentAt,
      paymentMethod: p.method,
      referenceNumber: `${p.caseNumber}-P1`,
      notes: "Historical payment.",
      recordedBy: ctx.agencies[p.agency].managerId,
      createdAt: p.paymentAt,
    }));
  if (payments.length > 0) await tx.insert(schema.paymentRecords).values(payments);

  const archive = fresh
    .filter((p) => p.values.status === "closed")
    .map((p) => {
      const overdue = Number(p.values.overdueAmount);
      const closedAt = p.values.closedAt!;
      const customer = customers[p.customerIndex];
      return {
        originalCaseId: newIds.get(p.caseNumber)!,
        enterpriseOrgId: ctx.enterpriseId,
        caseNumber: p.caseNumber,
        customerName: customer.name,
        customerPhone: customer.phone ?? null,
        dcaAgencyId: ctx.agencies[p.agency].id,
        dcaAgencyName: ctx.agencies[p.agency].name,
        resolutionType: p.paidCents >= cents(overdue) ? "full_payment" : "partial_settlement",
        originalAmount: p.values.originalAmount,
        recoveredAmount: money(p.paidCents),
        recoveryPercentage: Math.min((p.paidCents / cents(overdue)) * 100, 999.99).toFixed(2),
        totalDays: Math.floor((closedAt.getTime() - p.values.createdAt!.getTime()) / DAY_MS),
        closedBy: ctx.adminId,
        closedAt,
        createdAt: closedAt,
      };
    });
  if (archive.length > 0) await tx.insert(schema.completedCasesArchive).values(archive);
  return { fresh, payments: payments.length, archived: archive.length };
}

// SLA facts for every planned case (new or existing), from its stored dates.
async function writeSlaFacts(tx: Tx, ctx: HistoryContext, planned: readonly PlannedCase[]) {
  if (planned.length === 0) return;
  const rows = await tx
    .select({
      id: schema.cases.id,
      caseNumber: schema.cases.caseNumber,
      status: schema.cases.status,
      assignedAt: schema.cases.assignedAt,
      closedAt: schema.cases.closedAt,
      updatedAt: schema.cases.updatedAt,
      lastContact: schema.cases.lastContact,
    })
    .from(schema.cases)
    .where(
      and(
        eq(schema.cases.enterpriseOrgId, ctx.enterpriseId),
        inArray(schema.cases.caseNumber, planned.map((p) => p.caseNumber))
      )
    );
  const breachedOf = new Map(planned.map((p) => [p.caseNumber, p.breached]));
  const updates = rows.flatMap((row) => {
    if (!row.assignedAt || (row.status !== "closed" && row.status !== "written_off")) return [];
    const facts = slaFactsFor(row.caseNumber, breachedOf.get(row.caseNumber) ?? false, {
      assignedAt: row.assignedAt,
      closedAt: row.closedAt,
      updatedAt: row.updatedAt,
      status: row.status,
      lastContact: row.lastContact,
    });
    return [{ id: row.id, ...facts }];
  });
  // One statement per 200 cases instead of one per case (the demo reset
  // runs this against a remote database).
  const ts = (d: Date | null) => (d ? d.toISOString() : null);
  for (let i = 0; i < updates.length; i += 200) {
    const values = sql.join(
      updates.slice(i, i + 200).map(
        (u) => sql`(${u.id}::uuid, ${ts(u.firstContactAt)}::timestamptz, ${ts(u.resolvedAt)}::timestamptz, ${ts(u.statusChangedAt)}::timestamptz, ${ts(u.lastContact)}::timestamptz)`
      ),
      sql`, `
    );
    await tx.execute(sql`
      update cases set first_contact_at = v.first_contact_at, resolved_at = v.resolved_at,
        status_changed_at = v.status_changed_at, last_contact = v.last_contact
      from (values ${values}) as v(id, first_contact_at, resolved_at, status_changed_at, last_contact)
      where cases.id = v.id and cases.enterprise_org_id = ${ctx.enterpriseId}`);
  }
}

export async function seedHistory(db: Db, ctx: HistoryContext) {
  // The whole plan is generated every run, so the random sequence (and the
  // data) does not depend on what already exists.
  const random = rng(20261221);
  const customers = makeCustomers(random, ctx.enterpriseId, ctx.adminId);
  const planned = planCases(random, customers, ctx.now);

  return db.transaction(async (tx) => {
    const existing = await tx.query.customers.findMany({
      where: and(
        eq(schema.customers.enterpriseOrgId, ctx.enterpriseId),
        inArray(schema.customers.email, customers.map((c) => c.email))
      ),
    });
    const idByEmail = new Map(existing.map((c) => [c.email!, c.id]));
    const missing = customers.filter((c) => !idByEmail.has(c.email));
    if (missing.length > 0) {
      const created = await tx.insert(schema.customers).values(missing).returning();
      for (const c of created) idByEmail.set(c.email!, c.id);
    }

    const base = await insertPlanned(tx, ctx, customers, idByEmail, planned);
    await writeSlaFacts(tx, ctx, planned);

    // The last 30 days, per agency, from what is stored now.
    const policies = await loadPolicies(tx, ctx.enterpriseId);
    const finalRows = await loadFinalCases(tx, ctx.enterpriseId);
    const lastNumber = Math.max(
      CASES,
      ...finalRows.filter((r) => /^HIST-\d+$/.test(r.caseNumber)).map((r) => Number(r.caseNumber.slice(5)))
    );
    const topRandom = rng(20261222 + lastNumber);
    const recent: PlannedCase[] = [];
    let next = lastNumber + 1;
    const windowReport: Record<string, { finished: number; met: number; added: { met: number; breached: number } }> = {};
    for (const key of ["first", "second", "third"] as const) {
      const agencyId = ctx.agencies[key].id;
      const mine = finalRows.filter((r) => r.dcaAgencyId === agencyId).map(slaInput);
      const from = new Date(ctx.now.getTime() - WINDOW_DAYS * DAY_MS);
      const tally = complianceBetween(mine, policies, from, ctx.now);
      const add = topUpCounts(tally.total, tally.met);
      windowReport[ctx.agencies[key].name] = { finished: tally.total, met: tally.met, added: add };
      const outcomes = [...Array(add.met).fill(false), ...Array(add.breached).fill(true)] as boolean[];
      for (const breached of outcomes) {
        const closedDaysAgo = 3 + topRandom() * 22;
        recent.push(planOne(topRandom, customers, ctx.now, caseNumberOf(next), { agency: key, closedDaysAgo, breached }));
        next += 1;
      }
    }
    const top = await insertPlanned(tx, ctx, customers, idByEmail, recent);
    await writeSlaFacts(tx, ctx, recent);

    // Allocation decisions for history cases that have none yet.
    const allFinal = await loadFinalCases(tx, ctx.enterpriseId);
    const decided = await tx
      .select({ caseId: schema.allocationDecisions.caseId })
      .from(schema.allocationDecisions)
      .where(eq(schema.allocationDecisions.enterpriseOrgId, ctx.enterpriseId));
    const hasDecision = new Set(decided.map((d) => d.caseId));
    const decisions = decisionsWithoutLeakage(allFinal, policies)
      .filter((d) => !hasDecision.has(d.row.id))
      .map((d) => ({
        caseId: d.row.id,
        enterpriseOrgId: ctx.enterpriseId,
        chosenAgencyId: d.row.dcaAgencyId,
        method: "auto" as const,
        scores: [],
        recoveryProbability: d.probability.toFixed(4),
        priorityScore: null,
        reason: `Seeded history: probability from the ${d.trainedOn} case(s) final before this allocation`,
        decidedBy: ctx.adminId,
        createdAt: d.row.assignedAt!,
      }));
    for (let i = 0; i < decisions.length; i += 200) {
      await tx.insert(schema.allocationDecisions).values(decisions.slice(i, i + 200));
    }

    const fresh = [...base.fresh, ...top.fresh];
    const recovered = fresh.filter(
      (p) => p.values.status === "closed" && p.paidCents >= 0.8 * cents(Number(p.values.overdueAmount))
    ).length;
    return {
      customersCreated: missing.length,
      casesCreated: fresh.length,
      recentAdded: top.fresh.length,
      recovered,
      payments: base.payments + top.payments,
      archived: base.archived + top.archived,
      decisions: decisions.length,
      window: windowReport,
    };
  });
}
