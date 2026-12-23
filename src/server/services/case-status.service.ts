import { db } from "@/lib/db";
import type { NewCase } from "@/lib/db/schema";
import {
  checkTransition,
  isEscalatedStatus,
  stageFor,
  type CaseStatus,
} from "@/lib/workflow/case-workflow";
import {
  badRequest,
  forbidden,
  invalidTransition,
  notFound,
} from "@/server/errors";
import {
  findCaseForUpdate,
  updateCaseById,
} from "@/server/repositories/cases.repository";
import { insertArchiveRow } from "@/server/repositories/archive.repository";
import { findCustomerById } from "@/server/repositories/customers.repository";
import { findAgencyById } from "@/server/repositories/dca-agencies.repository";
import { scoped, type Scope } from "@/server/repositories/scope";
import type { Case } from "@/lib/db/schema";
import type { Tx } from "@/server/repositories/types";
import { toCents } from "@/server/money";
import type { ChangeStatusInput } from "@/server/validation/cases";
import type { AuthUser } from "./auth.service";
import { recordActivity, type ActivityAction } from "./audit.service";
import { toScopedCaseDto } from "./case-dto";
import { notify } from "./notifications.service";

const ACTION_FOR_STATUS: Partial<Record<CaseStatus, ActivityAction>> = {
  escalated: "escalate",
  resolved: "resolve",
  written_off: "write_off",
  closed: "close",
};

const DAY_MS = 24 * 60 * 60 * 1000;

// Closing a resolved case: a snapshot row in completed_cases_archive,
// written in the same transaction as the status change.
async function archiveCase(scope: Scope, closing: Case, user: AuthUser, closedAt: Date, tx: Tx) {
  const [customer, agency] = await Promise.all([
    findCustomerById(scope, closing.customerId),
    closing.dcaAgencyId ? findAgencyById(scope, closing.dcaAgencyId) : undefined,
  ]);
  const paid = toCents(closing.paidAmount);
  const overdue = toCents(closing.overdueAmount);
  const percentage = overdue > 0 ? Math.min((paid / overdue) * 100, 999.99) : 100;

  await insertArchiveRow(
    {
      originalCaseId: closing.id,
      enterpriseOrgId: closing.enterpriseOrgId,
      caseNumber: closing.caseNumber,
      customerName: customer?.name ?? null,
      customerPhone: customer?.phone ?? null,
      dcaAgencyId: closing.dcaAgencyId,
      dcaAgencyName: agency?.agencyName ?? null,
      resolutionType: paid >= overdue ? "full_payment" : "partial_settlement",
      originalAmount: closing.originalAmount,
      recoveredAmount: closing.paidAmount ?? "0",
      recoveryPercentage: percentage.toFixed(2),
      totalDays: closing.createdAt
        ? Math.floor((closedAt.getTime() - closing.createdAt.getTime()) / DAY_MS)
        : null,
      closedBy: user.id,
      closedAt,
      notes: closing.notes,
    },
    tx
  );
}

// ============================================
// CHANGE STATUS (POST /api/cases/:id/status)
// The case row is locked for the transaction, so the check and the write
// see the same status even when two requests race.
// ============================================
export async function changeCaseStatus(
  user: AuthUser,
  id: string,
  input: ChangeStatusInput
) {
  const scope = scoped(user);

  return db.transaction(async (tx) => {
    const existing = await findCaseForUpdate(scope, id, tx);
    if (!existing) {
      throw notFound("Case not found");
    }

    const check = checkTransition(existing, input.status, user);
    if (!check.ok) {
      throw check.error === "forbidden"
        ? forbidden(check.message)
        : invalidTransition(check.message);
    }
    if (check.reasonRequired && !input.reason) {
      throw badRequest(`A reason is required to move a case to ${input.status}`);
    }

    const reopening =
      (existing.status === "resolved" || existing.status === "written_off") &&
      (input.status === "allocated" || input.status === "unassigned");
    const now = new Date();
    const values: Partial<NewCase> = {
      status: input.status,
      stage: stageFor(input.status, existing.stage),
      isEscalated: isEscalatedStatus(input.status),
      updatedAt: now,
      statusChangedAt: now,
      ...(input.status === "closed" && { closedAt: now }),
      // The resolve SLA window ends at resolution; a reopened case is open again.
      ...(input.status === "resolved" && { resolvedAt: now }),
      ...(reopening && { resolvedAt: null }),
    };
    if (input.status === "closed") {
      await archiveCase(scope, existing, user, now, tx);
    }

    const updated = await updateCaseById(scope, id, values, tx);

    await recordActivity(
      {
        user,
        enterpriseOrgId: existing.enterpriseOrgId,
        action: reopening
          ? "reopen"
          : (ACTION_FOR_STATUS[input.status] ?? "status_change"),
        entityType: "case",
        entityId: id,
        entityName: existing.caseNumber,
        description: `Changed case ${existing.caseNumber} status from ${existing.status} to ${input.status}`,
        oldValues: { status: existing.status },
        newValues: { status: input.status, ...(input.reason && { reason: input.reason }) },
      },
      tx
    );

    // An escalation tells the other side: the agency when the admin
    // escalates, the enterprise when the agency's manager does.
    if (input.status === "escalated") {
      await notify(
        {
          enterpriseOrgId: existing.enterpriseOrgId,
          roles: user.role === "enterprise_admin" ? ["dca_manager", "assigned_agent"] : ["enterprise_admin"],
          type: "escalation",
          caseRef: { id, dcaAgencyId: existing.dcaAgencyId, assignedAgentId: existing.assignedAgentId },
          message: `Case ${existing.caseNumber} was escalated by ${user.name}${input.reason ? `: ${input.reason}` : ""}`,
          excludeUserId: user.id,
        },
        tx
      );
    }

    return toScopedCaseDto(scope, updated, tx);
  });
}
