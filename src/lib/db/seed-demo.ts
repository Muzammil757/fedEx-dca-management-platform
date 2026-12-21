/**
 * Demo business data. Run with: npm run db:seed-demo (after npm run db:seed).
 *
 * Idempotent: customers are matched by email and cases by case number, so a
 * second run adds only what is missing. Alerts and payments are added only
 * for cases created in this run. Demo cases are spread over both agencies
 * and their agents, so tenant isolation can be checked:
 *   first agency:  001 -> agent 1, 002 -> agent 2, 003 -> manager only
 *   second agency: 005 -> its agent, 006 -> manager only
 *   004 stays unassigned.
 */
import { config } from "dotenv";
config({ path: ".env.local" });

import { drizzle } from "drizzle-orm/postgres-js";
import { and, eq, inArray, isNull } from "drizzle-orm";
import postgres from "postgres";
import * as schema from "./schema";
import demo from "./demo-accounts.json";

type AgencyKey = "first" | "second";

const customerData = [
  {
    name: "Rajesh Kumar",
    email: "rajesh.kumar@example.com",
    phone: "9876543210",
    city: "Hyderabad",
    state: "Telangana",
    pincode: "500081",
    creditScore: 620,
    riskLevel: "high",
    notes: "Repeated missed payments.",
  },
  {
    name: "Priya Sharma",
    email: "priya.sharma@example.com",
    phone: "9876501234",
    city: "Bengaluru",
    state: "Karnataka",
    pincode: "560001",
    creditScore: 710,
    riskLevel: "medium",
    notes: "Responsive customer, follow-up required.",
  },
  {
    name: "Amit Verma",
    email: "amit.verma@example.com",
    phone: "9123456780",
    city: "Mumbai",
    state: "Maharashtra",
    pincode: "400001",
    creditScore: 540,
    riskLevel: "critical",
    notes: "High-value overdue account.",
  },
  {
    name: "Sneha Reddy",
    email: "sneha.reddy@example.com",
    phone: "9988776655",
    city: "Hyderabad",
    state: "Telangana",
    pincode: "500032",
    creditScore: 680,
    riskLevel: "low",
    notes: "Likely to resolve soon.",
  },
  {
    name: "Vikram Singh",
    email: "vikram.singh@example.com",
    phone: "9811122233",
    city: "Delhi",
    state: "Delhi",
    pincode: "110001",
    creditScore: 600,
    riskLevel: "high",
    notes: "Commercial account with disputed invoices.",
  },
  {
    name: "Ananya Das",
    email: "ananya.das@example.com",
    phone: "9830044556",
    city: "Kolkata",
    state: "West Bengal",
    pincode: "700001",
    creditScore: 690,
    riskLevel: "medium",
    notes: "Requested an instalment plan.",
  },
];

type DemoCase = Omit<
  schema.NewCase,
  "enterpriseOrgId" | "customerId" | "dcaAgencyId" | "assignedBy" | "assignedAt" | "assignedAgentId"
> & {
  customerEmail: string;
  agency: AgencyKey | null;
  agentEmail: string | null;
};

const hours = (h: number) => new Date(Date.now() + h * 60 * 60 * 1000);
const [firstAgent1, firstAgent2] = demo.firstAgency.agents.map((a) => a.email);
const secondAgent = demo.secondAgency.agents[0].email;

const caseData: DemoCase[] = [
  {
    caseNumber: "DCA-2026-001",
    customerEmail: "rajesh.kumar@example.com",
    agency: "first",
    agentEmail: firstAgent1,
    originalAmount: "125000.00",
    overdueAmount: "98500.00",
    paidAmount: "26500.00",
    status: "allocated",
    priority: "high",
    agingDays: 45,
    slaDeadline: hours(48),
    timeRemaining: 48,
    slaStatus: "at-risk",
    stage: "follow_up",
    isEscalated: false,
    aiProbability: 62,
    aiNextAction: "Schedule structured follow-up call and propose payment plan.",
    aiEstResolution: "14 days",
    contactAttempts: 3,
    notes: "Assigned to DCA for priority recovery.",
    tags: ["high-risk", "follow-up"],
  },
  {
    caseNumber: "DCA-2026-002",
    customerEmail: "priya.sharma@example.com",
    agency: "first",
    agentEmail: firstAgent2,
    originalAmount: "75000.00",
    overdueAmount: "50000.00",
    paidAmount: "25000.00",
    status: "negotiating",
    priority: "medium",
    agingDays: 28,
    slaDeadline: hours(96),
    timeRemaining: 96,
    slaStatus: "on-track",
    stage: "negotiation",
    isEscalated: false,
    aiProbability: 78,
    aiNextAction: "Offer revised settlement schedule.",
    aiEstResolution: "7 days",
    contactAttempts: 2,
    notes: "Customer is open to partial settlement.",
    tags: ["payment-plan"],
  },
  {
    caseNumber: "DCA-2026-003",
    customerEmail: "amit.verma@example.com",
    agency: "first",
    agentEmail: null,
    originalAmount: "240000.00",
    overdueAmount: "240000.00",
    paidAmount: "0.00",
    status: "escalated",
    priority: "critical",
    agingDays: 90,
    slaDeadline: hours(-24),
    timeRemaining: -24,
    slaStatus: "breached",
    stage: "legal_review",
    isEscalated: true,
    aiProbability: 34,
    aiNextAction: "Escalate for legal review due to repeated non-response.",
    aiEstResolution: "30+ days",
    contactAttempts: 6,
    notes: "Critical account. SLA breached.",
    tags: ["critical", "sla-breach", "legal-review"],
  },
  {
    caseNumber: "DCA-2026-004",
    customerEmail: "sneha.reddy@example.com",
    agency: null,
    agentEmail: null,
    originalAmount: "45000.00",
    overdueAmount: "45000.00",
    paidAmount: "0.00",
    status: "unassigned",
    priority: "low",
    agingDays: 12,
    slaDeadline: hours(120),
    timeRemaining: 120,
    slaStatus: "on-track",
    stage: "initial_contact",
    isEscalated: false,
    aiProbability: 85,
    aiNextAction: "Assign to available DCA for first contact.",
    aiEstResolution: "5 days",
    contactAttempts: 0,
    notes: "New case awaiting allocation.",
    tags: ["new"],
  },
  {
    caseNumber: "DCA-2026-005",
    customerEmail: "vikram.singh@example.com",
    agency: "second",
    agentEmail: secondAgent,
    originalAmount: "180000.00",
    overdueAmount: "160000.00",
    paidAmount: "20000.00",
    status: "contacted",
    priority: "high",
    agingDays: 38,
    slaDeadline: hours(30),
    timeRemaining: 30,
    slaStatus: "at-risk",
    stage: "follow_up",
    isEscalated: false,
    aiProbability: 55,
    aiNextAction: "Send itemised statement to resolve the invoice dispute.",
    aiEstResolution: "21 days",
    contactAttempts: 2,
    notes: "Commercial account handled by the second agency.",
    tags: ["commercial", "dispute"],
  },
  {
    caseNumber: "DCA-2026-006",
    customerEmail: "ananya.das@example.com",
    agency: "second",
    agentEmail: null,
    originalAmount: "60000.00",
    overdueAmount: "60000.00",
    paidAmount: "0.00",
    status: "allocated",
    priority: "medium",
    agingDays: 15,
    slaDeadline: hours(72),
    timeRemaining: 72,
    slaStatus: "on-track",
    stage: "initial_contact",
    isEscalated: false,
    aiProbability: 70,
    aiNextAction: "First contact to agree an instalment plan.",
    aiEstResolution: "10 days",
    contactAttempts: 0,
    notes: "Waiting for the manager to assign an agent.",
    tags: ["new"],
  },
];

async function seedDemoData() {
  console.log("🌱 Seeding demo business data...");

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error("❌ DATABASE_URL not found!");
    process.exit(1);
  }

  const client = postgres(connectionString, { max: 1, prepare: false });
  const db = drizzle(client, { schema });

  try {
    const enterprise = await db.query.organizations.findFirst({
      where: eq(schema.organizations.name, demo.enterpriseOrgName),
    });
    const adminUser = enterprise
      ? await db.query.users.findFirst({
          where: and(
            eq(schema.users.orgId, enterprise.id),
            eq(schema.users.role, "enterprise_admin")
          ),
        })
      : undefined;
    const firstManager = process.env.DCA_EMAIL
      ? await db.query.users.findFirst({
          where: eq(schema.users.email, process.env.DCA_EMAIL.toLowerCase()),
        })
      : undefined;
    const secondOrg = await db.query.organizations.findFirst({
      where: eq(schema.organizations.name, demo.secondAgency.name),
    });
    const agencies = {
      first: firstManager
        ? await db.query.dcaAgencies.findFirst({
            where: eq(schema.dcaAgencies.orgId, firstManager.orgId),
          })
        : undefined,
      second: secondOrg
        ? await db.query.dcaAgencies.findFirst({
            where: eq(schema.dcaAgencies.orgId, secondOrg.id),
          })
        : undefined,
    };
    const agentEmails = caseData.flatMap((c) => (c.agentEmail ? [c.agentEmail] : []));
    const agents = await db.query.users.findMany({
      where: inArray(schema.users.email, agentEmails),
    });

    if (!enterprise || !adminUser || !firstManager || !agencies.first || !agencies.second ||
        agents.length !== new Set(agentEmails).size) {
      console.error("❌ Organizations, agencies or demo users missing. Run npm run db:seed first.");
      process.exit(1);
    }
    const agentId = (email: string | null) =>
      email ? agents.find((a) => a.email === email)!.id : null;

    // Customers: create the ones missing (matched by email in the enterprise)
    const customers = new Map<string, string>();
    for (const customer of customerData) {
      const existing = await db.query.customers.findFirst({
        where: and(
          eq(schema.customers.enterpriseOrgId, enterprise.id),
          eq(schema.customers.email, customer.email)
        ),
      });
      const row =
        existing ??
        (
          await db
            .insert(schema.customers)
            .values({ ...customer, enterpriseOrgId: enterprise.id, createdBy: adminUser.id })
            .returning()
        )[0];
      customers.set(customer.email, row.id);
    }

    // Cases: create the ones missing; fill an empty agent on existing ones
    const now = new Date();
    const created = new Map<string, string>();
    for (const { customerEmail, agency, agentEmail, ...values } of caseData) {
      const agencyId = agency ? agencies[agency]!.id : null;
      const [row] = await db
        .insert(schema.cases)
        .values({
          ...values,
          enterpriseOrgId: enterprise.id,
          customerId: customers.get(customerEmail)!,
          dcaAgencyId: agencyId,
          assignedBy: agencyId ? adminUser.id : null,
          assignedAt: agencyId ? now : null,
          assignedAgentId: agentId(agentEmail),
        })
        .onConflictDoNothing({ target: schema.cases.caseNumber })
        .returning();
      if (row) {
        created.set(values.caseNumber, row.id);
      } else if (agentEmail && agencyId) {
        await db
          .update(schema.cases)
          .set({ assignedAgentId: agentId(agentEmail) })
          .where(
            and(
              eq(schema.cases.caseNumber, values.caseNumber),
              eq(schema.cases.dcaAgencyId, agencyId),
              isNull(schema.cases.assignedAgentId)
            )
          );
      }
    }

    // Alerts and payments for cases created in this run
    const alerts = [
      ["DCA-2026-001", "warning", "Case DCA-2026-001 is approaching SLA deadline."],
      ["DCA-2026-003", "breach", "Case DCA-2026-003 has breached SLA deadline."],
      ["DCA-2026-005", "warning", "Case DCA-2026-005 is approaching SLA deadline."],
    ] as const;
    for (const [caseNumber, alertType, message] of alerts) {
      const caseId = created.get(caseNumber);
      if (caseId) await db.insert(schema.slaAlerts).values({ caseId, alertType, message });
    }

    const payments = [
      ["DCA-2026-001", "26500.00", "upi", "UPI-DEMO-001", firstManager.id, "Partial payment received."],
      ["DCA-2026-002", "25000.00", "bank_transfer", "BANK-DEMO-002", firstManager.id, "Initial settlement payment."],
      ["DCA-2026-005", "20000.00", "cheque", "CHQ-DEMO-005", agentId(secondAgent)!, "First instalment received."],
    ] as const;
    for (const [caseNumber, amount, paymentMethod, referenceNumber, recordedBy, notes] of payments) {
      const caseId = created.get(caseNumber);
      if (caseId) {
        await db.insert(schema.paymentRecords).values({
          caseId, amount, paymentDate: now, paymentMethod, referenceNumber, recordedBy, notes,
        });
      }
    }

    // One metrics period for the first agency, if it has none
    const hasMetrics = await db.query.dcaPerformanceMetrics.findFirst({
      where: eq(schema.dcaPerformanceMetrics.dcaAgencyId, agencies.first.id),
    });
    if (!hasMetrics) {
      await db.insert(schema.dcaPerformanceMetrics).values({
        dcaAgencyId: agencies.first.id,
        periodStart: "2026-02-01",
        periodEnd: "2026-02-28",
        totalCases: 18,
        activeCases: 11,
        recoveredCases: 7,
        recoveryRate: "72.50",
        slaCompliance: "84.00",
        avgResolutionDays: 16,
        totalRecovered: "425000.00",
        rank: 1,
        trend: "up",
        weeklyTrend: [
          { week: "Week 1", recovered: 85000 },
          { week: "Week 2", recovered: 110000 },
          { week: "Week 3", recovered: 95000 },
          { week: "Week 4", recovered: 135000 },
        ],
      });
    }

    console.log(`✅ Demo data ready: ${created.size} new case(s), ${customers.size} customers checked.`);
    await client.end();
  } catch (error) {
    console.error("❌ Demo seed failed:", error);
    await client.end();
    process.exit(1);
  }

  process.exit(0);
}

seedDemoData();
