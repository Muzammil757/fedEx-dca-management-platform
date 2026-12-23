import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  allocationDecisions,
  cases,
  contactAttempts,
  customers,
  dcaAgencies,
} from "@/lib/db/schema";
import type { PriorityLabel } from "@/server/engine/priority";
import { OPEN_STATUSES, type CaseStatus } from "@/lib/workflow/case-workflow";
import type { Scope } from "./scope";
import type { Executor, Tx } from "./types";

// Reads and writes for the engine services (src/server/services/scoring.service.ts
// and allocation.service.ts). Every query is scoped.

const FINAL_STATUSES = ["closed", "written_off"] as const;

// Final cases with the customer fields the model needs.
export async function listTrainingCases(scope: Scope, executor: Executor = db) {
  return executor
    .select({
      status: cases.status,
      priority: cases.priority,
      enterpriseOrgId: cases.enterpriseOrgId,
      overdueAmount: cases.overdueAmount,
      paidAmount: cases.paidAmount,
      dueDate: cases.dueDate,
      assignedAt: cases.assignedAt,
      createdAt: cases.createdAt,
      closedAt: cases.closedAt,
      updatedAt: cases.updatedAt,
      firstContactAt: cases.firstContactAt,
      resolvedAt: cases.resolvedAt,
      statusChangedAt: cases.statusChangedAt,
      slaExtensionHours: cases.slaExtensionHours,
      dcaAgencyId: cases.dcaAgencyId,
      riskLevel: customers.riskLevel,
    })
    .from(cases)
    .innerJoin(customers, eq(customers.id, cases.customerId))
    .where(and(scope.cases(), inArray(cases.status, [...FINAL_STATUSES])));
}

const scoringColumns = {
  id: cases.id,
  caseNumber: cases.caseNumber,
  status: cases.status,
  overdueAmount: cases.overdueAmount,
  paidAmount: cases.paidAmount,
  dueDate: cases.dueDate,
  enterpriseOrgId: cases.enterpriseOrgId,
  assignedAt: cases.assignedAt,
  firstContactAt: cases.firstContactAt,
  resolvedAt: cases.resolvedAt,
  closedAt: cases.closedAt,
  statusChangedAt: cases.statusChangedAt,
  slaExtensionHours: cases.slaExtensionHours,
  recoveryProbability: cases.recoveryProbability,
  priorityScore: cases.priorityScore,
  priority: cases.priority,
  creditScore: customers.creditScore,
  riskLevel: customers.riskLevel,
  customerSegment: customers.segment,
};

export type ScoringRow = Awaited<ReturnType<typeof listOpenCasesForScoring>>[number];

// Open cases (all, or the given ids, optionally only some open statuses)
// with their customer's features, in id order. With lock, the case rows
// stay locked until the transaction ends.
export async function listOpenCasesForScoring(
  scope: Scope,
  executor: Executor,
  options: { caseIds?: readonly string[]; statuses?: readonly CaseStatus[]; lock?: boolean } = {}
) {
  const statuses = (options.statuses ?? OPEN_STATUSES).filter((s) => OPEN_STATUSES.includes(s));
  const conditions = [scope.cases(), inArray(cases.status, statuses)];
  if (options.caseIds) {
    if (options.caseIds.length === 0) return [];
    conditions.push(inArray(cases.id, [...options.caseIds]));
  }
  const query = executor
    .select(scoringColumns)
    .from(cases)
    .innerJoin(customers, eq(customers.id, cases.customerId))
    .where(and(...conditions))
    .orderBy(asc(cases.id));
  return options.lock ? query.for("update", { of: cases }) : query;
}

// Contact attempts of the given cases (for promises and the failed streak).
export async function listContactsOfCases(
  scope: Scope,
  caseIds: readonly string[],
  executor: Executor = db
) {
  if (caseIds.length === 0) return [];
  return executor
    .select({
      caseId: contactAttempts.caseId,
      outcome: contactAttempts.outcome,
      attemptedAt: contactAttempts.attemptedAt,
    })
    .from(contactAttempts)
    .where(and(scope.contactAttempts(), inArray(contactAttempts.caseId, [...caseIds])));
}

// Engine output is derived: updatedAt is left alone.
export async function setCaseProbability(
  scope: Scope,
  id: string,
  recoveryProbability: string,
  executor: Executor
) {
  await executor
    .update(cases)
    .set({ recoveryProbability })
    .where(and(eq(cases.id, id), scope.cases()));
}

export async function setCaseRank(
  scope: Scope,
  id: string,
  values: { priorityScore: number; priority: PriorityLabel },
  executor: Executor
) {
  await executor
    .update(cases)
    .set(values)
    .where(and(eq(cases.id, id), scope.cases()));
}

// One re-rank at a time per enterprise; released when the transaction ends.
export async function lockEnterpriseRanking(enterpriseOrgId: string, tx: Tx) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${"engine-rank:" + enterpriseOrgId}))`
  );
}

// An agency's load: its open cases in the caller's case scope.
function loadOf(scope: Scope) {
  return sql<number>`(
    select count(*)::int from ${cases}
    where ${cases.dcaAgencyId} = ${dcaAgencies.id}
      and ${inArray(cases.status, [...OPEN_STATUSES])}
      and ${scope.cases()}
  )`;
}

const agencyColumns = (scope: Scope) => ({
  id: dcaAgencies.id,
  agencyName: dcaAgencies.agencyName,
  status: dcaAgencies.status,
  maxActiveCases: dcaAgencies.maxActiveCases,
  specializations: dcaAgencies.specializations,
  load: loadOf(scope),
});

export type AgencyLoadRow = Awaited<ReturnType<typeof listAgenciesWithLoad>>[number];

// Every agency the scope sees, with its current load, in id order. With
// lockStatus, only agencies of that status are read and their rows are
// locked until the transaction ends (batch allocation).
export async function listAgenciesWithLoad(
  scope: Scope,
  executor: Executor,
  options: { lockStatus?: "active" } = {}
) {
  const query = executor
    .select(agencyColumns(scope))
    .from(dcaAgencies)
    .where(
      options.lockStatus
        ? and(scope.agencies(), eq(dcaAgencies.status, options.lockStatus))
        : scope.agencies()
    )
    .orderBy(asc(dcaAgencies.id));
  return options.lockStatus ? query.for("update") : query;
}

// Locks one agency row and recounts its load, so two allocations cannot
// both take the last place under its cap.
export async function lockAgencyWithLoad(scope: Scope, id: string, tx: Tx) {
  const [agency] = await tx
    .select({ id: dcaAgencies.id })
    .from(dcaAgencies)
    .where(and(eq(dcaAgencies.id, id), scope.agencies()))
    .for("update");
  if (!agency) return undefined;
  const [row] = await tx
    .select(agencyColumns(scope))
    .from(dcaAgencies)
    .where(and(eq(dcaAgencies.id, id), scope.agencies()));
  return row;
}

// Prediction accuracy (GET /api/engine/accuracy): for each final case, the
// recovery probability of its first allocation decision, i.e. the
// prediction made when the case was allocated, before its outcome.
export async function listFirstPredictionsOfFinalCases(scope: Scope, executor: Executor = db) {
  return executor
    .selectDistinctOn([allocationDecisions.caseId], {
      caseId: allocationDecisions.caseId,
      probability: allocationDecisions.recoveryProbability,
      decidedAt: allocationDecisions.createdAt,
      status: cases.status,
      overdueAmount: cases.overdueAmount,
      paidAmount: cases.paidAmount,
    })
    .from(allocationDecisions)
    .innerJoin(cases, eq(cases.id, allocationDecisions.caseId))
    .where(
      and(
        scope.allocationDecisions(),
        scope.cases(),
        inArray(cases.status, [...FINAL_STATUSES]),
        sql`${allocationDecisions.recoveryProbability} is not null`
      )
    )
    .orderBy(allocationDecisions.caseId, asc(allocationDecisions.createdAt), asc(allocationDecisions.id));
}

// Final cases with the dates that say when each finished (finishedAtOf),
// to count what the model knew at each prediction.
export async function listFinalCaseDates(scope: Scope, executor: Executor = db) {
  return executor
    .select({
      status: cases.status,
      resolvedAt: cases.resolvedAt,
      closedAt: cases.closedAt,
      statusChangedAt: cases.statusChangedAt,
      updatedAt: cases.updatedAt,
    })
    .from(cases)
    .where(and(scope.cases(), inArray(cases.status, [...FINAL_STATUSES])));
}
