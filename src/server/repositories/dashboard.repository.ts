import { and, eq, gte, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { activityLogs, caseNotes, contactAttempts, paymentRecords } from "@/lib/db/schema";
import type { Scope } from "./scope";
import type { Executor } from "./types";

// Escalations of the cases the caller sees (the case timeline's rows), for
// the dashboard's monthly escalation rate.
export async function listCaseEscalationsSince(scope: Scope, since: Date, executor: Executor = db) {
  return executor
    .select({ caseId: activityLogs.entityId, at: activityLogs.createdAt })
    .from(activityLogs)
    .where(and(scope.caseTimeline(), eq(activityLogs.action, "escalate"), gte(activityLogs.createdAt, since)));
}

// Audit coverage KPI (docs/PLAN.md section 8): of the payments, contact
// attempts and notes recorded since `since` on cases the caller sees, how
// many have an audit row about them.
export async function auditCoverageSince(scope: Scope, since: Date, executor: Executor = db) {
  // Qualified by table name: in a one-table select a bare column would
  // resolve to activity_logs inside the subquery.
  const audited = (table: "payment_records" | "contact_attempts" | "case_notes") =>
    sql<number>`count(*) filter (where exists (select 1 from activity_logs l where l.entity_id = ${sql.identifier(table)}.id))::int`;
  const [payments, contacts, notes] = await Promise.all([
    executor
      .select({ total: sql<number>`count(*)::int`, audited: audited("payment_records") })
      .from(paymentRecords)
      .where(and(scope.payments(), gte(paymentRecords.createdAt, since))),
    executor
      .select({ total: sql<number>`count(*)::int`, audited: audited("contact_attempts") })
      .from(contactAttempts)
      .where(and(scope.contactAttempts(), gte(contactAttempts.createdAt, since))),
    executor
      .select({ total: sql<number>`count(*)::int`, audited: audited("case_notes") })
      .from(caseNotes)
      .where(and(scope.caseNotes(), gte(caseNotes.createdAt, since))),
  ]);
  return { payments: payments[0]!, contacts: contacts[0]!, notes: notes[0]! };
}
