/**
 * Demo business data, shared by npm run db:seed-demo (src/lib/db/seed-demo.ts)
 * and "Reset demo data" (src/server/services/demo-reset.service.ts). Takes
 * the database or an open transaction; returns the report lines.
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
 * (seed-history.ts). The caller runs the engine recompute afterwards.
 */
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import * as schema from "./schema";
import demo from "./demo-accounts.json";
import { seedHistory, type SeedDb } from "./seed-history";
import { auditSeededRecords } from "./seed-audit";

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

export async function seedDemoBusinessData(db: SeedDb, firstManagerEmail: string): Promise<string[]> {
  const lines: string[] = [];
  const log = (line: string) => lines.push(line);
  {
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
    const firstManager = await db.query.users.findFirst({
      where: eq(schema.users.email, firstManagerEmail.toLowerCase()),
    });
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
      throw new Error("Organizations, agencies or demo users missing. Run npm run db:seed first.");
    }
    const agentId = (email: string | null) =>
      email ? agents.find((a) => a.email === email)!.id : null;

    // Batched: the demo reset runs this against a remote database, where
    // every round trip counts.

    // Customers: create the ones missing (matched by email in the enterprise)
    const existingCustomers = await db.query.customers.findMany({
      where: and(
        eq(schema.customers.enterpriseOrgId, enterprise.id),
        inArray(schema.customers.email, customerData.map((c) => c.email))
      ),
    });
    const customers = new Map(existingCustomers.map((c) => [c.email!, c.id]));
    const missingCustomers = customerData.filter((c) => !customers.has(c.email));
    if (missingCustomers.length > 0) {
      const inserted = await db
        .insert(schema.customers)
        .values(missingCustomers.map((c) => ({ ...c, enterpriseOrgId: enterprise.id, createdBy: adminUser.id })))
        .returning({ id: schema.customers.id, email: schema.customers.email });
      for (const c of inserted) customers.set(c.email!, c.id);
    }
    // Customers seeded before segments existed got the default
    // (consumer); give the commercial one its segment once.
    for (const existing of existingCustomers) {
      const seeded = customerData.find((c) => c.email === existing.email);
      if (seeded?.segment === "commercial" && existing.segment !== "commercial") {
        await db
          .update(schema.customers)
          .set({ segment: "commercial" })
          .where(eq(schema.customers.id, existing.id));
      }
    }

    // Cases: create the ones missing; fill an empty agent on existing ones
    const now = new Date();
    const insertedCases = await db
      .insert(schema.cases)
      .values(
        caseData.map(({ customerEmail, agency, agentEmail, ageingDays: _ageing, assignedHoursAgo, firstContactHoursAgo, ...values }) => {
          const agencyId = agency ? agencies[agency]!.id : null;
          return {
            ...values,
            enterpriseOrgId: enterprise.id,
            customerId: customers.get(customerEmail)!,
            dcaAgencyId: agencyId,
            assignedBy: agencyId ? adminUser.id : null,
            assignedAt: agencyId ? (hoursAgo(assignedHoursAgo) ?? now) : null,
            assignedAgentId: agentId(agentEmail),
            firstContactAt: agencyId ? hoursAgo(firstContactHoursAgo) : null,
            statusChangedAt: now,
          };
        })
      )
      .onConflictDoNothing({ target: schema.cases.caseNumber })
      .returning({ id: schema.cases.id, caseNumber: schema.cases.caseNumber });
    const created = new Map(insertedCases.map((c) => [c.caseNumber, c.id]));
    for (const { caseNumber, agency, agentEmail } of caseData) {
      const agencyId = agency ? agencies[agency]!.id : null;
      if (created.has(caseNumber) || !agentEmail || !agencyId) continue;
      await db
        .update(schema.cases)
        .set({ assignedAgentId: agentId(agentEmail) })
        .where(
          and(
            eq(schema.cases.caseNumber, caseNumber),
            eq(schema.cases.dcaAgencyId, agencyId),
            isNull(schema.cases.assignedAgentId)
          )
        );
    }

    // Due dates: each demo case falls due ageingDays before the run, so the
    // engine measures real ageing. Only cases without a due date are set,
    // so a rerun (or a date edited in the app) is left alone.
    const dueDates = sql.join(
      caseData.map(({ caseNumber, ageingDays }) => {
        const due = new Date(now.getTime() - ageingDays * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
        return sql`(${caseNumber}, ${due}::date)`;
      }),
      sql`, `
    );
    await db.execute(sql`
      update cases set due_date = v.due from (values ${dueDates}) as v(case_number, due)
      where cases.case_number = v.case_number and cases.due_date is null`);

    // SLA timestamps (v0.7.0): demo cases seeded before these columns
    // existed have assigned_at = their creation time and a first contact
    // before it. Each open, allocated demo case is aligned once to the
    // seed's values (relative to this run); an audit row marks it, so later
    // runs, and changes made in the app, leave it alone.
    const demoRows = await db.query.cases.findMany({
      where: and(
        inArray(schema.cases.caseNumber, caseData.map((c) => c.caseNumber)),
        eq(schema.cases.enterpriseOrgId, enterprise.id)
      ),
    });
    const demoIds = demoRows.map((r) => r.id);
    const markers = await db.query.activityLogs.findMany({
      columns: { entityId: true },
      where: and(
        inArray(schema.activityLogs.entityId, demoIds),
        sql`${schema.activityLogs.newValues} ->> 'slaAligned' = 'true'`
      ),
    });
    const marked = new Set(markers.map((m) => m.entityId));
    const demoContacts = await db.query.contactAttempts.findMany({
      columns: { caseId: true, attemptedAt: true },
      where: inArray(schema.contactAttempts.caseId, demoIds),
      orderBy: [asc(schema.contactAttempts.attemptedAt)],
    });
    const alignments = caseData.flatMap(({ caseNumber, assignedHoursAgo, firstContactHoursAgo }) => {
      if (assignedHoursAgo === null) return [];
      const row = demoRows.find((r) => r.caseNumber === caseNumber);
      if (!row?.dcaAgencyId || ["resolved", "closed", "written_off"].includes(row.status) || marked.has(row.id)) return [];
      const assignedAt = hoursAgo(assignedHoursAgo)!;
      // No seeded first contact: the earliest contact logged since the
      // (new) allocation, if any.
      const laterContact = demoContacts.find((c) => c.caseId === row.id && c.attemptedAt >= assignedAt);
      const firstContactAt = hoursAgo(firstContactHoursAgo) ?? laterContact?.attemptedAt ?? null;
      return [{ row, caseNumber, assignedAt, firstContactAt }];
    });
    if (alignments.length > 0) {
      await db.transaction(async (tx) => {
        const values = sql.join(
          alignments.map(
            (a) => sql`(${a.row.id}::uuid, ${a.assignedAt.toISOString()}::timestamptz, ${a.firstContactAt?.toISOString() ?? null}::timestamptz)`
          ),
          sql`, `
        );
        await tx.execute(sql`
          update cases set assigned_at = v.assigned_at, first_contact_at = v.first_contact_at, status_changed_at = v.assigned_at
          from (values ${values}) as v(id, assigned_at, first_contact_at) where cases.id = v.id`);
        await tx.insert(schema.activityLogs).values(
          alignments.map(({ row, caseNumber, assignedAt, firstContactAt }) => ({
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
          }))
        );
      });
    }
    const slaAligned = alignments.length;

    // Payments for cases created in this run. SLA alerts are raised by the
    // daily job (npm run sla:run), not seeded.
    const payments = [
      ["DCA-2026-001", "26500.00", "upi", "UPI-DEMO-001", firstManager.id, "Partial payment received."],
      ["DCA-2026-002", "25000.00", "bank_transfer", "BANK-DEMO-002", firstManager.id, "Initial settlement payment."],
      ["DCA-2026-005", "20000.00", "cheque", "CHQ-DEMO-005", agentId(secondAgent)!, "First instalment received."],
    ] as const;
    const newPayments = payments.flatMap(([caseNumber, amount, paymentMethod, referenceNumber, recordedBy, notes]) => {
      const caseId = created.get(caseNumber);
      return caseId ? [{ caseId, amount, paymentDate: now, paymentMethod, referenceNumber, recordedBy, notes }] : [];
    });
    if (newPayments.length > 0) await db.insert(schema.paymentRecords).values(newPayments);

    // Contact attempts and notes (Phase 3). Added per case only while the
    // case has none, so a rerun, or a case already worked in the UI, is left
    // alone. The outcomes fit each case's seeded status: allocated cases have
    // no reached contact yet, and the counts match cases.contactAttempts.
    const daysAgo = (d: number) => new Date(now.getTime() - d * 24 * 60 * 60 * 1000);
    const caseIdOf = (caseNumber: string) =>
      demoRows.find((c) => c.caseNumber === caseNumber)?.id;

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

    const withContacts = new Set(demoContacts.map((c) => c.caseId));
    const notedRows = await db.query.caseNotes.findMany({
      columns: { caseId: true },
      where: inArray(schema.caseNotes.caseId, demoIds),
    });
    const withNotes = new Set(notedRows.map((n) => n.caseId));
    const newContacts = Object.entries(contacts).flatMap(([caseNumber, rows]) => {
      const caseId = caseIdOf(caseNumber);
      if (!caseId || withContacts.has(caseId)) return [];
      return rows.map(([email, channel, outcome, ago, text]) => ({
        caseId, agentId: userIdOf(email), channel, outcome, notes: text, attemptedAt: daysAgo(ago),
      }));
    });
    const newNotes = Object.entries(notes).flatMap(([caseNumber, rows]) => {
      const caseId = caseIdOf(caseNumber);
      if (!caseId || withNotes.has(caseId)) return [];
      return rows.map(([email, noteType, content, isPrivate]) => ({
        caseId, authorId: userIdOf(email), noteType, content, isPrivate,
      }));
    });
    await db.transaction(async (tx) => {
      if (newContacts.length > 0) await tx.insert(schema.contactAttempts).values(newContacts);
      if (newNotes.length > 0) await tx.insert(schema.caseNotes).values(newNotes);
    });
    const seededContacts = newContacts.length;
    const seededNotes = newNotes.length;

    log(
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
    log(
      `✅ History: ${history.casesCreated} new historical case(s) (${history.recovered} recovered), ` +
        `${history.customersCreated} customer(s), ${history.payments} payment(s), ${history.archived} archive row(s), ` +
        `${history.decisions} allocation decision(s) added; ${history.recentAdded} recent case(s) for the last 30 days.`
    );
    for (const [agency, w] of Object.entries(history.window)) {
      log(
        `   last 30 days, ${agency}: ${w.met}/${w.finished} met before the top-up; added ${w.added.met} met, ${w.added.breached} breached`
      );
    }
    const audited = await auditSeededRecords(db, enterprise.id);
    log(
      `✅ Audit rows for seeded records: ${audited.payments} payment(s), ${audited.contacts} contact attempt(s), ${audited.notes} note(s)`
    );
  }
  return lines;
}
