import { db } from "@/lib/db";
import type { NewCase } from "@/lib/db/schema";
import { badRequest, forbidden, notFound } from "@/server/errors";
import {
  deleteCaseById,
  findCaseById,
  findCaseWithDetails,
  insertCase,
  listCases as listScopedCases,
  updateCaseById,
} from "@/server/repositories/cases.repository";
import { findCustomerById } from "@/server/repositories/customers.repository";
import { findAgencyById } from "@/server/repositories/dca-agencies.repository";
import { scoped } from "@/server/repositories/scope";
import {
  DCA_UPDATABLE_FIELDS,
  type CreateCaseInput,
  type ListCasesQuery,
  type UpdateCaseInput,
} from "@/server/validation/cases";
import { isDcaUser, type AuthUser } from "./auth.service";
import { recordActivity, type ActivityAction } from "./audit.service";
import { toCaseDto } from "./mappers";

// ============================================
// HELPERS
// ============================================
function generateCaseNumber(): string {
  const timestamp = Date.now().toString().slice(-8);
  const random = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `DCA-${new Date().getFullYear()}-${timestamp}-${random}`;
}

// ============================================
// LIST
// Every lookup goes through scoped(user): a case outside the caller's scope
// is never found, so it returns 404 (see docs/PLAN.md, tenancy decisions).
// ============================================
export async function listCases(user: AuthUser, filters: ListCasesQuery) {
  const cases = await listScopedCases(scoped(user), filters);
  return cases.map(toCaseDto);
}

// ============================================
// GET
// ============================================
export async function getCase(user: AuthUser, id: string) {
  const caseData = await findCaseWithDetails(scoped(user), id);
  if (!caseData) {
    throw notFound("Case not found");
  }
  return caseData;
}

// ============================================
// CREATE (admin): for the admin's own enterprise, with its own customer
// ============================================
export async function createCase(admin: AuthUser, input: CreateCaseInput) {
  const scope = scoped(admin);
  if (!(await findCustomerById(scope, input.customerId))) {
    throw badRequest("Customer not found");
  }
  if (
    input.dcaAgencyId &&
    !(await findAgencyById(scope, input.dcaAgencyId))
  ) {
    throw badRequest("DCA agency not found");
  }

  const caseNumber = generateCaseNumber();
  const isAssigned = Boolean(input.dcaAgencyId);
  const initialStatus = isAssigned ? "allocated" : "unassigned";

  return db.transaction(async (tx) => {
    const newCase = await insertCase(
      {
        caseNumber,
        enterpriseOrgId: admin.orgId,
        customerId: input.customerId,
        dcaAgencyId: input.dcaAgencyId || null,
        assignedBy: isAssigned ? admin.id : null,
        assignedAt: isAssigned ? new Date() : null,
        originalAmount: input.originalAmount,
        overdueAmount: input.overdueAmount,
        paidAmount: "0",
        interestRate: input.interestRate ?? null,
        penaltyAmount: input.penaltyAmount ?? null,
        status: initialStatus,
        priority: input.priority || "medium",
        agingDays: input.agingDays || 0,
        dueDate: input.dueDate || null,
        slaDeadline: input.slaDeadline ?? null,
        slaStatus: "on-track",
        stage: "initial_contact",
        notes: input.notes || null,
        tags: input.tags || [],
      },
      tx
    );

    await recordActivity(
      {
        user: admin,
        action: "create",
        entityType: "case",
        entityId: newCase.id,
        entityName: caseNumber,
        description: `Created case: ${caseNumber}`,
        newValues: {
          caseNumber,
          customerId: input.customerId,
          dcaAgencyId: input.dcaAgencyId,
          originalAmount: input.originalAmount,
          overdueAmount: input.overdueAmount,
          status: initialStatus,
          priority: input.priority,
        },
      },
      tx
    );

    if (isAssigned) {
      await recordActivity(
        {
          user: admin,
          action: "assign",
          entityType: "case",
          entityId: newCase.id,
          entityName: caseNumber,
          description: `Assigned case ${caseNumber} to DCA`,
          newValues: { dcaAgencyId: input.dcaAgencyId },
        },
        tx
      );
    }

    return newCase;
  });
}

// ============================================
// UPDATE (admin: all fields; DCA: own cases, limited fields)
// ============================================
export async function updateCase(
  user: AuthUser,
  id: string,
  input: UpdateCaseInput
) {
  const scope = scoped(user);
  const existingCase = await findCaseById(scope, id);
  if (!existingCase) {
    throw notFound("Case not found");
  }

  if (isDcaUser(user)) {
    const allowed: readonly string[] = DCA_UPDATABLE_FIELDS;
    const invalidFields = Object.keys(input).filter(
      (key) => !allowed.includes(key)
    );
    if (invalidFields.length > 0) {
      throw forbidden(`DCA cannot update fields: ${invalidFields.join(", ")}`);
    }
  }

  const updateData: Partial<NewCase> = { updatedAt: new Date() };
  for (const [field, value] of Object.entries(input)) {
    if (value !== undefined) {
      (updateData as Record<string, unknown>)[field] = value;
    }
  }

  // Handle assignment
  const assignmentChanged =
    input.dcaAgencyId !== undefined &&
    input.dcaAgencyId !== existingCase.dcaAgencyId;

  if (assignmentChanged) {
    // A new agency starts without an agent; the old agency's agent loses it.
    updateData.assignedAgentId = null;
    if (input.dcaAgencyId) {
      if (!(await findAgencyById(scope, input.dcaAgencyId))) {
        throw badRequest("DCA agency not found");
      }
      updateData.assignedBy = user.id;
      updateData.assignedAt = new Date();
      updateData.status =
        existingCase.status === "unassigned" ? "allocated" : existingCase.status;
    } else {
      updateData.assignedBy = null;
      updateData.assignedAt = null;
      updateData.status = "unassigned";
    }
  }

  // Determine action type for logging
  let action: ActivityAction = "update";
  let description = `Updated case: ${existingCase.caseNumber}`;

  if (assignmentChanged) {
    action = input.dcaAgencyId ? "assign" : "unassign";
    description = input.dcaAgencyId
      ? `Assigned case ${existingCase.caseNumber} to DCA`
      : `Unassigned case ${existingCase.caseNumber}`;
  } else if (input.status && input.status !== existingCase.status) {
    action = "status_change";
    description = `Changed case ${existingCase.caseNumber} status from ${existingCase.status} to ${input.status}`;
  } else if (input.isEscalated && !existingCase.isEscalated) {
    action = "escalate";
    description = `Escalated case: ${existingCase.caseNumber}`;
  } else if (
    input.isPaused !== undefined &&
    input.isPaused !== existingCase.isPaused
  ) {
    action = input.isPaused ? "pause" : "resume";
    description = input.isPaused
      ? `Paused case: ${existingCase.caseNumber}`
      : `Resumed case: ${existingCase.caseNumber}`;
  }

  return db.transaction(async (tx) => {
    const updatedCase = await updateCaseById(scope, id, updateData, tx);

    await recordActivity(
      {
        user,
        enterpriseOrgId: existingCase.enterpriseOrgId,
        action,
        entityType: "case",
        entityId: id,
        entityName: existingCase.caseNumber,
        description,
        oldValues: {
          status: existingCase.status,
          priority: existingCase.priority,
          dcaAgencyId: existingCase.dcaAgencyId,
          isEscalated: existingCase.isEscalated,
          isPaused: existingCase.isPaused,
        },
        newValues: updateData,
      },
      tx
    );

    return updatedCase;
  });
}

// ============================================
// DELETE (admin)
// ============================================
export async function deleteCase(admin: AuthUser, id: string) {
  const scope = scoped(admin);
  const existingCase = await findCaseById(scope, id);
  if (!existingCase) {
    throw notFound("Case not found");
  }

  await db.transaction(async (tx) => {
    // Cascades to notes, payments, alerts
    await deleteCaseById(scope, id, tx);

    await recordActivity(
      {
        user: admin,
        action: "delete",
        entityType: "case",
        entityId: id,
        entityName: existingCase.caseNumber,
        description: `Deleted case: ${existingCase.caseNumber}`,
        oldValues: {
          caseNumber: existingCase.caseNumber,
          status: existingCase.status,
          customerId: existingCase.customerId,
          originalAmount: existingCase.originalAmount,
        },
      },
      tx
    );
  });
}
