import { and, asc, eq, gte, inArray, isNotNull, max, sql } from "drizzle-orm";
import {
  activityLogs,
  cases,
  dcaAgencies,
  paymentRecords,
} from "@/lib/db/schema";
import { OPEN_STATUSES } from "@/lib/workflow/case-workflow";
import type { Scope } from "./scope";
import type { Executor, Tx } from "./types";

// Reads for the daily SLA and rules job (src/server/services/daily-job.service.ts).
// Every query is scoped; the job uses enterpriseScope.

// One run per enterprise at a time; false when another run holds it.
// Released when the transaction ends.
export async function tryLockDailyJob(enterpriseOrgId: string, tx: Tx): Promise<boolean> {
  const rows = await tx.execute(
    sql`select pg_try_advisory_xact_lock(hashtext(${"daily-job:" + enterpriseOrgId})) as locked`
  );
  const first = (rows as unknown as { locked: boolean }[])[0];
  return Boolean(first?.locked);
}

const jobColumns = {
  id: cases.id,
  caseNumber: cases.caseNumber,
  enterpriseOrgId: cases.enterpriseOrgId,
  status: cases.status,
  priority: cases.priority,
  stage: cases.stage,
  dcaAgencyId: cases.dcaAgencyId,
  assignedAgentId: cases.assignedAgentId,
  assignedAt: cases.assignedAt,
  firstContactAt: cases.firstContactAt,
  resolvedAt: cases.resolvedAt,
  closedAt: cases.closedAt,
  statusChangedAt: cases.statusChangedAt,
  slaExtensionHours: cases.slaExtensionHours,
  lastContact: cases.lastContact,
  reviewFlaggedAt: cases.reviewFlaggedAt,
  dueDate: cases.dueDate,
};

export type JobCaseRow = Awaited<ReturnType<typeof listOpenCasesForJob>>[number];

// Open cases held by an agency, locked until the job's transaction ends,
// in id order (the order batch allocation locks them in).
export async function listOpenCasesForJob(scope: Scope, tx: Tx) {
  return tx
    .select(jobColumns)
    .from(cases)
    .where(and(scope.cases(), inArray(cases.status, [...OPEN_STATUSES]), isNotNull(cases.dcaAgencyId)))
    .orderBy(asc(cases.id))
    .for("update", { of: cases });
}

// Every case of the enterprise with the fields the snapshots and agency
// compliance need (no lock).
export async function listCasesForMetrics(scope: Scope, executor: Executor) {
  return executor
    .select({
      ...jobColumns,
      overdueAmount: cases.overdueAmount,
      paidAmount: cases.paidAmount,
      updatedAt: cases.updatedAt,
    })
    .from(cases)
    .where(and(scope.cases(), isNotNull(cases.dcaAgencyId)));
}

export type MetricsCaseRow = Awaited<ReturnType<typeof listCasesForMetrics>>[number];

// Payments on the scope's cases since a date.
export async function listPaymentsSince(scope: Scope, since: Date, executor: Executor) {
  return executor
    .select({ caseId: paymentRecords.caseId, amount: paymentRecords.amount, paymentDate: paymentRecords.paymentDate })
    .from(paymentRecords)
    .where(and(scope.payments(), gte(paymentRecords.paymentDate, since)));
}

// The latest payment of each given case.
export async function listLastPayments(scope: Scope, caseIds: readonly string[], executor: Executor) {
  if (caseIds.length === 0) return [];
  return executor
    .select({ caseId: paymentRecords.caseId, at: max(paymentRecords.paymentDate) })
    .from(paymentRecords)
    .where(and(scope.payments(), inArray(paymentRecords.caseId, [...caseIds])))
    .groupBy(paymentRecords.caseId);
}

// Escalations recorded since a date (audit rows on cases).
export async function listEscalationsSince(scope: Scope, since: Date, executor: Executor) {
  return executor
    .select({ caseId: activityLogs.entityId, at: activityLogs.createdAt })
    .from(activityLogs)
    .where(
      and(
        scope.activityLogs(),
        eq(activityLogs.entityType, "case"),
        eq(activityLogs.action, "escalate"),
        gte(activityLogs.createdAt, since)
      )
    );
}

// Agencies the enterprise sees, locked (rule 3 may flag one).
export async function listAgenciesForJob(scope: Scope, tx: Tx) {
  return tx
    .select({
      id: dcaAgencies.id,
      orgId: dcaAgencies.orgId,
      agencyName: dcaAgencies.agencyName,
      status: dcaAgencies.status,
      commissionRate: dcaAgencies.commissionRate,
    })
    .from(dcaAgencies)
    .where(scope.agencies())
    .orderBy(asc(dcaAgencies.id))
    .for("update");
}
