import { db } from "@/lib/db";
import type { NewCase } from "@/lib/db/schema";
import {
  badRequest,
  forbidden,
  notFound,
} from "@/server/errors";
import {
  deleteCaseById,
  findCaseById,
  findCaseForUpdate,
  findCaseWithDetails,
  insertCase,
  listCases as listScopedCases,
  updateCaseById,
} from "@/server/repositories/cases.repository";
import { findCustomerById } from "@/server/repositories/customers.repository";
import { deleteArchiveRowsForCase } from "@/server/repositories/archive.repository";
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
import { computedCaseFields, loadPolicyLookup } from "./sla-context";
import { rerankAfterCommit, scoreCasesInTx } from "./scoring.service";

// ============================================
// HELPERS
// ============================================
// Random part from crypto: many cases can be created in one import.
export function generateCaseNumber(): string {
  const timestamp = Date.now().toString().slice(-8);
  const random = crypto.randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase();
  return `DCA-${new Date().getFullYear()}-${timestamp}-${random}`;
}

// ============================================
// LIST
// Every lookup goes through scoped(user): a case outside the caller's scope
// is never found, so it returns 404 (see docs/PLAN.md, tenancy decisions).
// ============================================
export async function listCases(user: AuthUser, filters: ListCasesQuery) {
  const scope = scoped(user);
  const cases = await listScopedCases(scope, filters);
  const policies = await loadPolicyLookup(scope, cases);
  const now = new Date();
  return cases.map((c) => toCaseDto(c, policies, now));
}

// ============================================
// GET
// ============================================
export async function getCase(user: AuthUser, id: string) {
  const scope = scoped(user);
  const caseData = await findCaseWithDetails(scope, id);
  if (!caseData) {
    throw notFound("Case not found");
  }
  // The row with its computed ageing and SLA (docs/PLAN.md section 6).
  const policies = await loadPolicyLookup(scope, [caseData]);
  return { ...caseData, ...computedCaseFields(caseData, policies) };
}

// ============================================
// CREATE (admin): for the admin's own enterprise, with its own customer
// ============================================
// New cases start unassigned (allocation: POST /api/cases/:id/allocate).
// The engine scores the case in the same transaction and re-ranks the
// enterprise's open cases right after commit.
export async function createCase(admin: AuthUser, input: CreateCaseInput) {
  const scope = scoped(admin);
  if (!(await findCustomerById(scope, input.customerId))) {
    throw badRequest("Customer not found");
  }

  const caseNumber = generateCaseNumber();

  const created = await db.transaction(async (tx) => {
    const newCase = await insertCase(
      {
        caseNumber,
        enterpriseOrgId: admin.orgId,
        customerId: input.customerId,
        originalAmount: input.originalAmount,
        overdueAmount: input.overdueAmount,
        paidAmount: "0",
        interestRate: input.interestRate ?? null,
        penaltyAmount: input.penaltyAmount ?? null,
        status: "unassigned",
        statusChangedAt: new Date(),
        dueDate: input.dueDate || null,
        stage: "initial_contact",
        notes: input.notes || null,
        tags: input.tags || [],
      },
      tx
    );
    const probability = (await scoreCasesInTx(admin.orgId, [newCase.id], tx)).get(newCase.id);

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
          originalAmount: input.originalAmount,
          overdueAmount: input.overdueAmount,
          status: "unassigned",
          recoveryProbability: probability,
        },
      },
      tx
    );

    return newCase;
  });

  await rerankAfterCommit(admin.orgId);
  return (await findCaseById(scope, created.id)) ?? created;
}

// ============================================
// UPDATE (admin: case fields; DCA: own cases, nextFollowUp and notes only).
// The status, paid amount, contact fields, priority and agency are not
// editable here (see validation/cases.ts); allocation is in
// allocation.service.ts.
// ============================================
export async function updateCase(
  user: AuthUser,
  id: string,
  input: UpdateCaseInput
) {
  const scope = scoped(user);

  if (isDcaUser(user)) {
    const allowed: readonly string[] = DCA_UPDATABLE_FIELDS;
    const invalidFields = Object.entries(input)
      .filter(([key, value]) => value !== undefined && !allowed.includes(key))
      .map(([key]) => key);
    if (invalidFields.length > 0) {
      throw forbidden(`DCA cannot update fields: ${invalidFields.join(", ")}`);
    }
  }

  return db.transaction(async (tx) => {
    const existingCase = await findCaseForUpdate(scope, id, tx);
    if (!existingCase) {
      throw notFound("Case not found");
    }

    const updateData: Partial<NewCase> = { updatedAt: new Date() };
    for (const [field, value] of Object.entries(input)) {
      if (value !== undefined) {
        (updateData as Record<string, unknown>)[field] = value;
      }
    }

    if (
      input.overdueAmount !== undefined &&
      Number(input.overdueAmount) < Number(existingCase.paidAmount ?? 0)
    ) {
      throw badRequest("The overdue amount cannot be less than the amount already paid");
    }

    let action: ActivityAction = "update";
    let description = `Updated case: ${existingCase.caseNumber}`;
    if (
      input.isPaused !== undefined &&
      input.isPaused !== existingCase.isPaused
    ) {
      action = input.isPaused ? "pause" : "resume";
      description = input.isPaused
        ? `Paused case: ${existingCase.caseNumber}`
        : `Resumed case: ${existingCase.caseNumber}`;
    }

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
    // Cascades to notes, contacts, payments, alerts; the archive row has no
    // foreign key, so it is removed here.
    await deleteArchiveRowsForCase(scope, id, tx);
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
