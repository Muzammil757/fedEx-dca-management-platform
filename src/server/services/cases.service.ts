import { db } from "@/lib/db";
import type { NewCase } from "@/lib/db/schema";
import { badRequest, forbidden, notFound } from "@/server/errors";
import {
  deleteCaseById,
  findCaseById,
  findCaseWithDetails,
  insertCase,
  listAgencyCases,
  listAllCases,
  updateCaseById,
} from "@/server/repositories/cases.repository";
import { findCustomerById } from "@/server/repositories/customers.repository";
import {
  findAgencyById,
  findAgencyByUserId,
} from "@/server/repositories/dca-agencies.repository";
import {
  DCA_UPDATABLE_FIELDS,
  type CreateCaseInput,
  type ListCasesQuery,
  type UpdateCaseInput,
} from "@/server/validation/cases";
import { isDcaUser, type AuthUser } from "./auth.service";
import { recordActivity, type ActivityAction } from "./audit.service";

// ============================================
// HELPERS
// ============================================
function generateCaseNumber(): string {
  const timestamp = Date.now().toString().slice(-8);
  const random = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `DCA-${new Date().getFullYear()}-${timestamp}-${random}`;
}

// A DCA user may only touch cases allocated to their own agency.
async function assertDcaOwnsCase(
  user: AuthUser,
  caseAgencyId: string | null,
  message: string
) {
  if (!isDcaUser(user)) return;
  const agency = await findAgencyByUserId(user.id);
  if (!agency || caseAgencyId !== agency.id) {
    throw forbidden(message);
  }
}

// ============================================
// LIST
// ============================================
export async function listCases(user: AuthUser, filters: ListCasesQuery) {
  if (user.role === "enterprise_admin") {
    return listAllCases(filters);
  }

  const agency = await findAgencyByUserId(user.id);
  return agency ? listAgencyCases(agency.id, filters) : [];
}

// ============================================
// GET
// ============================================
export async function getCase(user: AuthUser, id: string) {
  const caseData = await findCaseWithDetails(id);
  if (!caseData) {
    throw notFound("Case not found");
  }

  await assertDcaOwnsCase(
    user,
    caseData.dcaAgencyId,
    "Forbidden: You can only view your assigned cases"
  );

  return caseData;
}

// ============================================
// CREATE (admin)
// ============================================
export async function createCase(admin: AuthUser, input: CreateCaseInput) {
  if (!(await findCustomerById(input.customerId))) {
    throw badRequest("Customer not found");
  }
  if (input.dcaAgencyId && !(await findAgencyById(input.dcaAgencyId))) {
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
  const existingCase = await findCaseById(id);
  if (!existingCase) {
    throw notFound("Case not found");
  }

  if (isDcaUser(user)) {
    await assertDcaOwnsCase(
      user,
      existingCase.dcaAgencyId,
      "Forbidden: You can only update your assigned cases"
    );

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
    if (input.dcaAgencyId) {
      if (!(await findAgencyById(input.dcaAgencyId))) {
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
    const updatedCase = await updateCaseById(id, updateData, tx);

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
  const existingCase = await findCaseById(id);
  if (!existingCase) {
    throw notFound("Case not found");
  }

  await db.transaction(async (tx) => {
    // Cascades to notes, payments, alerts
    await deleteCaseById(id, tx);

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
