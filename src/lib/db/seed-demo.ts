/**
 * Demo business data. Run with: npm run db:seed-demo (after npm run db:seed).
 *
 * Idempotent: customers are matched by email and cases by case number, so a
 * second run adds only what is missing. Alerts and payments are added only
 * for cases created in this run; contact attempts and notes for demo cases
 * that have none yet. Demo cases are spread over both agencies
 * and their agents, so tenant isolation can be checked:
 *   first agency:  001 -> agent 1, 002 -> agent 2, 003 -> manager only
 *   second agency: 005 -> its agent, 006 -> manager only
 *   004 stays unassigned.
 * Customers get a segment (consumer, or commercial for Vikram Singh).
 * Then 250 historical cases HIST-0001..HIST-0250 over the three agencies
 * (seed-history.ts), and a full engine recompute at the end.
 */
import { config } from "dotenv";
config({ path: ".env.local" });

import { drizzle } from "drizzle-orm/postgres-js";
import { and, asc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import postgres from "postgres";
import * as schema from "./schema";
import demo from "./demo-accounts.json";
import { seedHistory } from "./seed-history";
import { auditSeededRecords } from "./seed-audit";
import { describeSummary, runRecomputeFromScript } from "@/server/run-recompute";

type AgencyKey = "first" | "second";

const customerData: (Omit<schema.NewCustomer, "enterpriseOrgId"> & { email: string })[] = [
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
    segment: "commercial",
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
  // Days since the due date at seed time (sets the due date).
  ageingDays: number;
  // SLA timing at seed time, so each demo case starts in a known SLA state
  // (001 and 005 at risk, 003 breached, 002 and 006 on track).
  assignedHoursAgo: number | null;
  firstContactHoursAgo: number | null;
};

const hoursAgo = (h: number | null) => (h === null ? null : new Date(Date.now() - h * 60 * 60 * 1000));
const [firstAgent1, firstAgent2] = demo.firstAgency.agents.map((a) => a.email);
const secondAgent = demo.secondAgency.agents[0].email;

const caseData: DemoCase[] = [
  {
    caseNumber: "DCA-2026-001",
    assignedHoursAgo: 40,
    firstContactHoursAgo: null,
    customerEmail: "rajesh.kumar@example.com",
    agency: "first",
    agentEmail: firstAgent1,
    originalAmount: "125000.00",
    overdueAmount: "98500.00",
    paidAmount: "26500.00",
    status: "allocated",
    priority: "high",
    ageingDays: 45,
    stage: "follow_up",
    isEscalated: false,
    contactAttempts: 3,
    notes: "Assigned to DCA for priority recovery.",
    tags: ["high-risk", "follow-up"],
  },
  {
    caseNumber: "DCA-2026-002",
    assignedHoursAgo: 480,
    firstContactHoursAgo: 456,
    customerEmail: "priya.sharma@example.com",
    agency: "first",
    agentEmail: firstAgent2,
    originalAmount: "75000.00",
    overdueAmount: "50000.00",
    paidAmount: "25000.00",
    status: "negotiating",
    priority: "medium",
    ageingDays: 28,
    stage: "negotiation",
    isEscalated: false,
    contactAttempts: 2,
    notes: "Customer is open to partial settlement.",
    tags: ["payment-plan"],
  },
  {
    caseNumber: "DCA-2026-003",
    assignedHoursAgo: 840,
    firstContactHoursAgo: 816,
    customerEmail: "amit.verma@example.com",
    agency: "first",
    agentEmail: null,
    originalAmount: "240000.00",
    overdueAmount: "240000.00",
    paidAmount: "0.00",
    status: "escalated",
    priority: "critical",
    ageingDays: 90,
    stage: "legal_review",
    isEscalated: true,
    contactAttempts: 6,
    notes: "Critical account. SLA breached.",
    tags: ["critical", "sla-breach", "legal-review"],
  },
  {
    caseNumber: "DCA-2026-004",
    assignedHoursAgo: null,
    firstContactHoursAgo: null,
    customerEmail: "sneha.reddy@example.com",
    agency: null,
    agentEmail: null,
    originalAmount: "45000.00",
    overdueAmount: "45000.00",
    paidAmount: "0.00",
    status: "unassigned",
    priority: "low",
    ageingDays: 12,
    stage: "initial_contact",
    isEscalated: false,
    contactAttempts: 0,
    notes: "New case awaiting allocation.",
    tags: ["new"],
  },
  {
    caseNumber: "DCA-2026-005",
    assignedHoursAgo: 912,
    firstContactHoursAgo: 888,
    customerEmail: "vikram.singh@example.com",
    agency: "second",
    agentEmail: secondAgent,
    originalAmount: "180000.00",
    overdueAmount: "160000.00",
    paidAmount: "20000.00",
    status: "contacted",
    priority: "high",
    ageingDays: 38,
    stage: "follow_up",
    isEscalated: false,
    contactAttempts: 2,
    notes: "Commercial account handled by the second agency.",
    tags: ["commercial", "dispute"],
  },
  {
    caseNumber: "DCA-2026-006",
    assignedHoursAgo: 10,
    firstContactHoursAgo: null,
    customerEmail: "ananya.das@example.com",
    agency: "second",
    agentEmail: null,
    originalAmount: "60000.00",
    overdueAmount: "60000.00",
    paidAmount: "0.00",
    status: "allocated",
    priority: "medium",
    ageingDays: 15,
    stage: "initial_contact",
    isEscalated: false,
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
    const thirdOrg = await db.query.organizations.findFirst({
      where: eq(schema.organizations.name, demo.thirdAgency.name),
    });
    const managers = await db.query.users.findMany({
      where: inArray(schema.users.email, [demo.secondAgency.manager.email, demo.thirdAgency.manager.email]),
    });
    const managerId = (email: string) => managers.find((m) => m.email === email)?.id;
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
      third: thirdOrg
        ? await db.query.dcaAgencies.findFirst({
            where: eq(schema.dcaAgencies.orgId, thirdOrg.id),
          })
        : undefined,
    };
    const agentEmails = caseData.flatMap((c) => (c.agentEmail ? [c.agentEmail] : []));
    const agents = await db.query.users.findMany({
      where: inArray(schema.users.email, agentEmails),
    });

    if (!enterprise || !adminUser || !firstManager || !agencies.first || !agencies.second ||
        !agencies.third || !managerId(demo.secondAgency.manager.email) ||
        !managerId(demo.thirdAgency.manager.email) || agents.length !== new Set(agentEmails).size) {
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
      // Customers seeded before segments existed got the default
      // (consumer); give the commercial one its segment once.
      if (existing && customer.segment === "commercial" && existing.segment !== "commercial") {
        await db
          .update(schema.customers)
          .set({ segment: "commercial" })
          .where(eq(schema.customers.id, existing.id));
      }
      customers.set(customer.email, row.id);
    }

    // Cases: create the ones missing; fill an empty agent on existing ones
    const now = new Date();
    const created = new Map<string, string>();
    for (const { customerEmail, agency, agentEmail, ageingDays: _ageing, assignedHoursAgo, firstContactHoursAgo, ...values } of caseData) {
      const agencyId = agency ? agencies[agency]!.id : null;
      const [row] = await db
        .insert(schema.cases)
        .values({
          ...values,
          enterpriseOrgId: enterprise.id,
          customerId: customers.get(customerEmail)!,
          dcaAgencyId: agencyId,
          assignedBy: agencyId ? adminUser.id : null,
          assignedAt: agencyId ? (hoursAgo(assignedHoursAgo) ?? now) : null,
          assignedAgentId: agentId(agentEmail),
          firstContactAt: agencyId ? hoursAgo(firstContactHoursAgo) : null,
          statusChangedAt: now,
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

    // Due dates: each demo case falls due ageingDays before the run, so the
    // engine measures real ageing. Only cases without a due date are set,
    // so a rerun (or a date edited in the app) is left alone.
    for (const { caseNumber, ageingDays } of caseData) {
      const due = new Date(now.getTime() - ageingDays * 24 * 60 * 60 * 1000);
      await db
        .update(schema.cases)
        .set({ dueDate: due.toISOString().slice(0, 10) })
        .where(and(eq(schema.cases.caseNumber, caseNumber), isNull(schema.cases.dueDate)));
    }

    // SLA timestamps (v0.7.0): demo cases seeded before these columns
    // existed have assigned_at = their creation time and a first contact
    // before it. Each open, allocated demo case is aligned once to the
    // seed's values (relative to this run); an audit row marks it, so later
    // runs, and changes made in the app, leave it alone.
    let slaAligned = 0;
    for (const { caseNumber, assignedHoursAgo, firstContactHoursAgo } of caseData) {
      if (assignedHoursAgo === null) continue;
      const row = await db.query.cases.findFirst({
        where: and(eq(schema.cases.caseNumber, caseNumber), eq(schema.cases.enterpriseOrgId, enterprise.id)),
      });
      if (!row?.dcaAgencyId || ["resolved", "closed", "written_off"].includes(row.status)) continue;
      const marked = await db.query.activityLogs.findFirst({
        where: and(
          eq(schema.activityLogs.entityId, row.id),
          sql`${schema.activityLogs.newValues} ->> 'slaAligned' = 'true'`
        ),
      });
      if (marked) continue;
      const assignedAt = hoursAgo(assignedHoursAgo)!;
      // No seeded first contact: the earliest contact logged since the
      // (new) allocation, if any.
      const laterContact = await db.query.contactAttempts.findFirst({
        where: and(eq(schema.contactAttempts.caseId, row.id), gte(schema.contactAttempts.attemptedAt, assignedAt)),
        orderBy: [asc(schema.contactAttempts.attemptedAt)],
      });
      const firstContactAt = hoursAgo(firstContactHoursAgo) ?? laterContact?.attemptedAt ?? null;
      await db.transaction(async (tx) => {
        await tx
          .update(schema.cases)
          .set({ assignedAt, firstContactAt, statusChangedAt: assignedAt })
          .where(eq(schema.cases.id, row.id));
        await tx.insert(schema.activityLogs).values({
          orgId: enterprise.id,
          enterpriseOrgId: enterprise.id,
          userEmail: "demo seed",
          userRole: "system",
          action: "update",
          entityType: "case",
          entityId: row.id,
          entityName: caseNumber,
          description: `Demo seed aligned the SLA timestamps of case ${caseNumber}`,
          oldValues: { assignedAt: row.assignedAt, firstContactAt: row.firstContactAt, statusChangedAt: row.statusChangedAt },
          newValues: { slaAligned: true, assignedAt, firstContactAt, statusChangedAt: assignedAt },
        });
      });
      slaAligned += 1;
    }

    // Payments for cases created in this run. SLA alerts are raised by the
    // daily job (npm run sla:run), not seeded.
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

    // Contact attempts and notes (Phase 3). Added per case only while the
    // case has none, so a rerun, or a case already worked in the UI, is left
    // alone. The outcomes fit each case's seeded status: allocated cases have
    // no reached contact yet, and the counts match cases.contactAttempts.
    const daysAgo = (d: number) => new Date(now.getTime() - d * 24 * 60 * 60 * 1000);
    const caseRows = await db.query.cases.findMany({
      where: inArray(schema.cases.caseNumber, caseData.map((c) => c.caseNumber)),
    });
    const caseIdOf = (caseNumber: string) =>
      caseRows.find((c) => c.caseNumber === caseNumber)?.id;

    type Channel = (typeof schema.contactChannelEnum.enumValues)[number];
    type Outcome = (typeof schema.contactOutcomeEnum.enumValues)[number];
    const contacts: Record<string, [string, Channel, Outcome, number, string][]> = {
      "DCA-2026-001": [
        [firstAgent1, "call", "no_answer", 6, "No answer on mobile."],
        [firstAgent1, "email", "no_answer", 4, "Reminder email sent, no reply."],
        [firstAgent1, "call", "no_answer", 1, "Voicemail left."],
      ],
      "DCA-2026-002": [
        [firstAgent2, "call", "reached", 10, "Customer confirmed the debt."],
        [firstAgent2, "call", "promise_to_pay", 3, "Agreed to pay in two parts."],
      ],
      "DCA-2026-003": [
        [firstManager.email, "call", "no_answer", 40, "No answer."],
        [firstManager.email, "call", "no_answer", 33, "No answer."],
        [firstManager.email, "email", "no_answer", 26, "Statement emailed."],
        [firstManager.email, "visit", "wrong_contact", 19, "Address on file is outdated."],
        [firstManager.email, "call", "refused", 12, "Customer refused to discuss."],
        [firstManager.email, "email", "no_answer", 5, "Final notice emailed."],
      ],
      "DCA-2026-005": [
        [secondAgent, "call", "reached", 9, "Spoke to the finance team."],
        [secondAgent, "email", "dispute", 4, "Customer disputes two invoices."],
      ],
    };
    const notes: Record<string, [string, string, string, boolean][]> = {
      "DCA-2026-001": [
        [firstAgent1, "general", "Customer usually answers after 6 pm.", false],
      ],
      "DCA-2026-002": [
        [firstAgent2, "payment", "Second part of the settlement due next week.", false],
      ],
      "DCA-2026-003": [
        [firstManager.email, "escalation", "Escalated after six attempts without a reply.", false],
        [adminUser.email, "legal", "Admin only: prepare for legal review if no reply in 7 days.", true],
      ],
      "DCA-2026-005": [
        [secondAgent, "contact", "Itemised statement requested by the customer.", false],
      ],
    };
    const people = await db.query.users.findMany({
      where: inArray(schema.users.email, [
        ...new Set([...Object.values(contacts), ...Object.values(notes)].flat().map((r) => r[0])),
      ]),
    });
    const userIdOf = (email: string) => people.find((p) => p.email === email)!.id;

    let seededContacts = 0;
    let seededNotes = 0;
    await db.transaction(async (tx) => {
      for (const [caseNumber, rows] of Object.entries(contacts)) {
        const caseId = caseIdOf(caseNumber);
        if (!caseId) continue;
        const has = await tx.query.contactAttempts.findFirst({
          where: eq(schema.contactAttempts.caseId, caseId),
        });
        if (has) continue;
        await tx.insert(schema.contactAttempts).values(
          rows.map(([email, channel, outcome, ago, text]) => ({
            caseId, agentId: userIdOf(email), channel, outcome, notes: text, attemptedAt: daysAgo(ago),
          }))
        );
        seededContacts += rows.length;
      }
      for (const [caseNumber, rows] of Object.entries(notes)) {
        const caseId = caseIdOf(caseNumber);
        if (!caseId) continue;
        const has = await tx.query.caseNotes.findFirst({
          where: eq(schema.caseNotes.caseId, caseId),
        });
        if (has) continue;
        await tx.insert(schema.caseNotes).values(
          rows.map(([email, noteType, content, isPrivate]) => ({
            caseId, authorId: userIdOf(email), noteType, content, isPrivate,
          }))
        );
        seededNotes += rows.length;
      }
    });

    console.log(
      `✅ Demo data ready: ${created.size} new case(s), ${customers.size} customers checked, ` +
        `${seededContacts} contact attempt(s) and ${seededNotes} note(s) added; ` +
        `SLA timestamps aligned on ${slaAligned} demo case(s).`
    );

    // Historical cases for the engine (docs/PLAN.md 5.5)
    const history = await seedHistory(db, {
      enterpriseId: enterprise.id,
      adminId: adminUser.id,
      now,
      agencies: {
        first: { id: agencies.first.id, name: agencies.first.agencyName, managerId: firstManager.id },
        second: { id: agencies.second.id, name: agencies.second.agencyName, managerId: managerId(demo.secondAgency.manager.email)! },
        third: { id: agencies.third.id, name: agencies.third.agencyName, managerId: managerId(demo.thirdAgency.manager.email)! },
      },
    });
    console.log(
      `✅ History: ${history.casesCreated} new historical case(s) (${history.recovered} recovered), ` +
        `${history.customersCreated} customer(s), ${history.payments} payment(s), ${history.archived} archive row(s), ` +
        `${history.decisions} allocation decision(s) added; ${history.recentAdded} recent case(s) for the last 30 days.`
    );
    for (const [agency, w] of Object.entries(history.window)) {
      console.log(
        `   last 30 days, ${agency}: ${w.met}/${w.finished} met before the top-up; added ${w.added.met} met, ${w.added.breached} breached`
      );
    }
    const audited = await auditSeededRecords(db, enterprise.id);
    console.log(
      `✅ Audit rows for seeded records: ${audited.payments} payment(s), ${audited.contacts} contact attempt(s), ${audited.notes} note(s)`
    );
    await client.end();

    // Full recompute: every open case's probability and priority.
    for (const summary of await runRecomputeFromScript()) {
      console.log(`✅ Engine recompute: ${describeSummary(summary)}`);
    }
  } catch (error) {
    console.error("❌ Demo seed failed:", error);
    await client.end();
    process.exit(1);
  }

  process.exit(0);
}

seedDemoData();
