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
import { scoped } from "@/server/repositories/scope";
import type { ChangeStatusInput } from "@/server/validation/cases";
import type { AuthUser } from "./auth.service";
import { recordActivity, type ActivityAction } from "./audit.service";
import { toCaseDto } from "./mappers";

const ACTION_FOR_STATUS: Partial<Record<CaseStatus, ActivityAction>> = {
  escalated: "escalate",
  resolved: "resolve",
  written_off: "write_off",
};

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
      existing.status === "resolved" || existing.status === "written_off";
    const values: Partial<NewCase> = {
      status: input.status,
      stage: stageFor(input.status, existing.stage),
      isEscalated: isEscalatedStatus(input.status),
      updatedAt: new Date(),
    };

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

    return toCaseDto(updated);
  });
}
