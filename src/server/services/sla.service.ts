// SLA policies, extensions and alerts (docs/PLAN.md section 6, "SLA,
// automation and governance decisions").
import { db } from "@/lib/db";
import type { CasePriority, SlaPolicy } from "@/lib/db/schema";
import { isOpenStatus } from "@/lib/workflow/case-workflow";
import { DEFAULT_SLA_POLICIES } from "@/server/engine/sla";
import { conflict, notFound } from "@/server/errors";
import { findCaseForUpdate, updateCaseById } from "@/server/repositories/cases.repository";
import {
  findSlaAlert,
  findSlaPolicyForUpdate,
  listSlaAlerts,
  listSlaPolicies,
  markSlaAlertRead,
  upsertSlaPolicy,
} from "@/server/repositories/sla.repository";
import { scoped } from "@/server/repositories/scope";
import type {
  ListSlaAlertsQuery,
  SlaExtensionInput,
  UpdateSlaPolicyInput,
} from "@/server/validation/sla";
import type { AuthUser } from "./auth.service";
import { recordActivity } from "./audit.service";
import { toScopedCaseDto } from "./case-dto";
import { rerankAfterCommit } from "./scoring.service";

const PRIORITIES: CasePriority[] = ["critical", "high", "medium", "low"];

export function toPolicyDto(p: Pick<SlaPolicy, "priority" | "firstContactHours" | "resolveHours" | "atRiskPercent" | "alertAtRisk" | "escalateOnBreach" | "notifyRoles"> & Partial<SlaPolicy>) {
  return {
    enterpriseOrgId: p.enterpriseOrgId ?? null,
    priority: p.priority,
    firstContactHours: p.firstContactHours,
    resolveHours: p.resolveHours,
    atRiskPercent: p.atRiskPercent,
    alertAtRisk: p.alertAtRisk,
    escalateOnBreach: p.escalateOnBreach,
    notifyRoles: p.notifyRoles,
    updatedAt: p.updatedAt?.toISOString() ?? null,
  };
}

// ============================================
// POLICIES: everyone reads the policies that apply to its cases (an
// enterprise without a row for a priority uses the default); the admin
// edits its own.
// ============================================
export async function listPolicies(user: AuthUser) {
  const rows = await listSlaPolicies(scoped(user));
  if (user.role !== "enterprise_admin") return rows.map(toPolicyDto);
  return PRIORITIES.map((priority) => {
    const row = rows.find((r) => r.priority === priority);
    if (row) return toPolicyDto(row);
    const d = DEFAULT_SLA_POLICIES[priority];
    return toPolicyDto({ ...d, enterpriseOrgId: user.orgId, alertAtRisk: true, escalateOnBreach: false, notifyRoles: [] });
  });
}

export async function updatePolicy(admin: AuthUser, priority: CasePriority, input: UpdateSlaPolicyInput) {
  const scope = scoped(admin);
  const result = await db.transaction(async (tx) => {
    const before = await findSlaPolicyForUpdate(scope, priority, tx);
    const now = new Date();
    const row = await upsertSlaPolicy(
      {
        enterpriseOrgId: admin.orgId,
        priority,
        ...input,
        updatedBy: admin.id,
        updatedAt: now,
      },
      tx
    );
    await recordActivity(
      {
        user: admin,
        action: "update",
        entityType: "sla_policy",
        entityId: row.id,
        entityName: `SLA policy: ${priority}`,
        description: `Updated the ${priority} SLA policy`,
        oldValues: before ? { ...toPolicyDto(before) } : undefined,
        newValues: { ...input },
      },
      tx
    );
    return row;
  });
  // The at-risk share changes priorities ("SLA at risk" raises urgency).
  await rerankAfterCommit(admin.orgId);
  return toPolicyDto(result);
}

// ============================================
// EXTENSION (POST /api/cases/:id/sla-extension, admin): hours added to the
// resolve window of an open, allocated case, with a reason.
// ============================================
export async function extendSla(admin: AuthUser, caseId: string, input: SlaExtensionInput) {
  const scope = scoped(admin);
  const result = await db.transaction(async (tx) => {
    const existing = await findCaseForUpdate(scope, caseId, tx);
    if (!existing) throw notFound("Case not found");
    if (!isOpenStatus(existing.status) || !existing.assignedAt) {
      throw conflict("Only an open case allocated to an agency has an SLA to extend");
    }
    const total = (existing.slaExtensionHours ?? 0) + input.hours;
    if (total > 24 * 180) throw conflict("A case's SLA can be extended by at most 180 days in total");
    const updated = await updateCaseById(scope, caseId, { slaExtensionHours: total, updatedAt: new Date() }, tx);
    await recordActivity(
      {
        user: admin,
        action: "sla_extend",
        entityType: "case",
        entityId: caseId,
        entityName: existing.caseNumber,
        description: `Extended the SLA of case ${existing.caseNumber} by ${input.hours} hour(s): ${input.reason}`,
        oldValues: { slaExtensionHours: existing.slaExtensionHours },
        newValues: { slaExtensionHours: total, hours: input.hours, reason: input.reason },
      },
      tx
    );
    return { updated, enterpriseOrgId: existing.enterpriseOrgId };
  });
  await rerankAfterCommit(result.enterpriseOrgId);
  return toScopedCaseDto(scope, result.updated);
}

// ============================================
// ALERTS: scoped through their case; marking one read is shared state on
// the SLA Monitoring page, so it is audited.
// ============================================
export async function listAlerts(user: AuthUser, query: ListSlaAlertsQuery) {
  const rows = await listSlaAlerts(scoped(user), {
    unreadOnly: query.unread,
    limit: query.limit,
    caseId: query.caseId,
  });
  return rows.map((a) => ({
    id: a.id,
    caseId: a.caseId,
    caseNumber: a.case?.caseNumber ?? null,
    caseStatus: a.case?.status ?? null,
    priority: a.case?.priority ?? null,
    alertType: a.alertType,
    kind: a.kind,
    message: a.message,
    isRead: a.isRead ?? false,
    readAt: a.readAt?.toISOString() ?? null,
    createdAt: (a.createdAt ?? new Date()).toISOString(),
  }));
}

export async function markAlertRead(user: AuthUser, id: string) {
  const scope = scoped(user);
  return db.transaction(async (tx) => {
    const found = await findSlaAlert(scope, id, tx);
    if (!found) throw notFound("Alert not found");
    const changed = await markSlaAlertRead(scope, id, user.id, new Date(), tx);
    if (changed) {
      await recordActivity(
        {
          user,
          enterpriseOrgId: found.enterpriseOrgId,
          action: "update",
          entityType: "sla_alert",
          entityId: id,
          entityName: found.caseNumber,
          description: `Marked the SLA alert on case ${found.caseNumber} as read`,
          newValues: { isRead: true },
        },
        tx
      );
    }
    return { id, isRead: true, changed: Boolean(changed) };
  });
}
