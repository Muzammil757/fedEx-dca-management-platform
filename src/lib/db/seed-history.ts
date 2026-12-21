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
 */
import { and, eq, inArray } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "./schema";

type Db = ReturnType<typeof drizzle<typeof schema>>;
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
};

function planCases(random: () => number, customers: HistoryCustomer[], now: Date): PlannedCase[] {
  return Array.from({ length: CASES }, (_, i) => {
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
    const agency = agencyFor(random, segment);

    const logit =
      0.4 +
      (RISK_EFFECT[customer.riskLevel ?? "medium"] ?? 0) +
      (overdueCents < cents(25000) ? 0.4 : overdueCents > cents(100000) ? -0.6 : 0) +
      (ageing <= 30 ? 0.6 : ageing <= 90 ? 0.1 : ageing <= 180 ? -0.5 : -1.1) +
      agencySkill(agency, segment, overdueCents);
    const recovered = random() < logistic(logit);

    const closedAt = new Date(now.getTime() - (2 + random() * 360) * DAY_MS);
    const duration = 10 + Math.floor(random() * 110);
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
    const breached = random() < SLA_BREACH[agency] + (recovered ? 0 : 0.1);
    const attempts = 1 + Math.floor(random() * 8);
    const originalCents = Math.round(overdueCents * (1 + random() * 0.3));
    const paymentAt = new Date(closedAt.getTime() - (1 + Math.floor(random() * 5)) * DAY_MS);
    const method = METHODS[Math.floor(random() * METHODS.length)];

    return {
      caseNumber: `HIST-${String(i + 1).padStart(4, "0")}`,
      customerIndex,
      agency,
      paidCents,
      paymentAt,
      method,
      values: {
        caseNumber: `HIST-${String(i + 1).padStart(4, "0")}`,
        assignedAt,
        originalAmount: money(originalCents),
        overdueAmount: money(overdueCents),
        paidAmount: money(paidCents),
        status,
        priority: "medium",
        agingDays: ageing,
        dueDate: dateOnly(dueDate),
        slaStatus: breached ? "breached" : "on-track",
        stage: status === "written_off" ? "legal_review" : paidCents >= overdueCents ? "negotiation" : "payment_plan",
        isEscalated: false,
        contactAttempts: attempts,
        lastContact: new Date(closedAt.getTime() - 3 * DAY_MS),
        closedAt: status === "closed" ? closedAt : null,
        notes: "Historical case (engine training data).",
        tags: ["history"],
        createdAt,
        updatedAt: closedAt,
      },
    };
  });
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

    const recovered = fresh.filter(
      (p) => p.values.status === "closed" && p.paidCents >= 0.8 * cents(Number(p.values.overdueAmount))
    ).length;
    return {
      customersCreated: missing.length,
      casesCreated: fresh.length,
      recovered,
      payments: payments.length,
      archived: archive.length,
    };
  });
}
