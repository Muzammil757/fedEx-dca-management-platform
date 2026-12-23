import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  cases,
  slaAlerts,
  slaPolicies,
  type CasePriority,
  type NewSlaAlert,
  type NewSlaPolicy,
} from "@/lib/db/schema";
import type { Scope } from "./scope";
import type { Executor } from "./types";

// ============================================
// SLA POLICIES (one row per enterprise and priority)
// ============================================
export async function listSlaPolicies(scope: Scope, executor: Executor = db) {
  return executor
    .select()
    .from(slaPolicies)
    .where(scope.slaPolicies())
    .orderBy(slaPolicies.enterpriseOrgId, slaPolicies.resolveHours);
}

// Policies of the given enterprises, read with the caller's scope.
export async function listSlaPoliciesOf(
  scope: Scope,
  enterpriseOrgIds: readonly string[],
  executor: Executor = db
) {
  if (enterpriseOrgIds.length === 0) return [];
  return executor
    .select()
    .from(slaPolicies)
    .where(and(scope.slaPolicies(), inArray(slaPolicies.enterpriseOrgId, [...enterpriseOrgIds])));
}

export async function findSlaPolicyForUpdate(
  scope: Scope,
  priority: CasePriority,
  executor: Executor
) {
  const [row] = await executor
    .select()
    .from(slaPolicies)
    .where(and(scope.slaPolicies(), eq(slaPolicies.priority, priority)))
    .for("update");
  return row;
}

// Insert or update the admin's own policy for a priority.
export async function upsertSlaPolicy(values: NewSlaPolicy, executor: Executor = db) {
  const [row] = await executor
    .insert(slaPolicies)
    .values(values)
    .onConflictDoUpdate({
      target: [slaPolicies.enterpriseOrgId, slaPolicies.priority],
      set: {
        firstContactHours: values.firstContactHours,
        resolveHours: values.resolveHours,
        atRiskPercent: values.atRiskPercent,
        alertAtRisk: values.alertAtRisk,
        escalateOnBreach: values.escalateOnBreach,
        notifyRoles: values.notifyRoles,
        updatedBy: values.updatedBy,
        updatedAt: values.updatedAt,
      },
    })
    .returning();
  return row;
}

// ============================================
// SLA ALERTS (scoped through their case)
// ============================================
export async function listSlaAlerts(
  scope: Scope,
  options: { unreadOnly?: boolean; limit: number; caseId?: string }
) {
  const conditions = [scope.slaAlerts()];
  if (options.unreadOnly) conditions.push(sql`coalesce(${slaAlerts.isRead}, false) = false`);
  if (options.caseId) conditions.push(eq(slaAlerts.caseId, options.caseId));
  return db.query.slaAlerts.findMany({
    where: and(...conditions),
    orderBy: [desc(slaAlerts.createdAt)],
    limit: options.limit,
    with: {
      case: { columns: { id: true, caseNumber: true, status: true, priority: true, dcaAgencyId: true } },
    },
  });
}

export async function findSlaAlert(scope: Scope, id: string, executor: Executor = db) {
  const [row] = await executor
    .select({ alert: slaAlerts, caseNumber: cases.caseNumber, enterpriseOrgId: cases.enterpriseOrgId })
    .from(slaAlerts)
    .innerJoin(cases, eq(cases.id, slaAlerts.caseId))
    .where(and(eq(slaAlerts.id, id), scope.slaAlerts()));
  return row;
}

export async function markSlaAlertRead(
  scope: Scope,
  id: string,
  userId: string,
  at: Date,
  executor: Executor = db
) {
  const [row] = await executor
    .update(slaAlerts)
    .set({ isRead: true, readBy: userId, readAt: at })
    .where(and(eq(slaAlerts.id, id), scope.slaAlerts(), isNull(slaAlerts.readAt)))
    .returning();
  return row;
}

// The daily job raises each alert once: a dedupe key already present
// inserts nothing. Returns the rows actually inserted.
export async function insertSlaAlertsOnce(values: NewSlaAlert[], executor: Executor) {
  if (values.length === 0) return [];
  return executor
    .insert(slaAlerts)
    .values(values)
    .onConflictDoNothing({ target: slaAlerts.dedupeKey })
    .returning();
}
