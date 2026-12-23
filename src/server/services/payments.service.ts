import { db } from "@/lib/db";
import type { NewCase } from "@/lib/db/schema";
import { isOpenStatus } from "@/lib/workflow/case-workflow";
import { conflict, notFound } from "@/server/errors";
import { fromCents, toCents } from "@/server/money";
import {
  findCaseById,
  findCaseForUpdate,
  updateCaseById,
} from "@/server/repositories/cases.repository";
import { insertPayment, listPayments } from "@/server/repositories/payments.repository";
import { scoped } from "@/server/repositories/scope";
import type { CreatePaymentInput } from "@/server/validation/case-activity";
import type { AuthUser } from "./auth.service";
import { recordActivity } from "./audit.service";
import { toPaymentDto } from "./mappers";
import { toScopedCaseDto } from "./case-dto";
import { rerankAfterCommit, scoreCasesInTx } from "./scoring.service";

export async function listCasePayments(user: AuthUser, caseId: string) {
  const scope = scoped(user);
  if (!(await findCaseById(scope, caseId))) throw notFound("Case not found");
  return (await listPayments(scope, caseId)).map(toPaymentDto);
}

// ============================================
// RECORD PAYMENT: the case's agency or the enterprise admin, on an open
// case that has an agency. One transaction with the case row locked: the
// payment row, the case's paid amount, the automatic resolve when the
// overdue amount is fully paid, and the audit rows all commit together, and
// a second payment on the same case waits and sees the new paid amount.
// ============================================
export async function recordPayment(user: AuthUser, caseId: string, input: CreatePaymentInput) {
  const scope = scoped(user);

  const result = await db.transaction(async (tx) => {
    const existing = await findCaseForUpdate(scope, caseId, tx);
    if (!existing) throw notFound("Case not found");
    if (!isOpenStatus(existing.status)) {
      throw conflict(`Payments cannot be recorded on a ${existing.status} case`);
    }
    if (!existing.dcaAgencyId) {
      throw conflict("Payments can only be recorded on a case allocated to an agency");
    }

    const amount = toCents(input.amount);
    const paid = toCents(existing.paidAmount);
    const overdue = toCents(existing.overdueAmount);
    const outstanding = overdue - paid;
    if (amount > outstanding) {
      throw conflict(
        `The payment exceeds the outstanding amount of ${fromCents(Math.max(outstanding, 0))}`,
        { outstanding: fromCents(Math.max(outstanding, 0)) }
      );
    }

    const payment = await insertPayment(
      {
        caseId,
        amount: fromCents(amount),
        paymentDate: input.paymentDate ?? new Date(),
        paymentMethod: input.paymentMethod,
        referenceNumber: input.referenceNumber ?? null,
        notes: input.notes ?? null,
        recordedBy: user.id,
      },
      tx
    );

    const newPaid = paid + amount;
    const fullyPaid = newPaid >= overdue;
    const values: Partial<NewCase> = {
      paidAmount: fromCents(newPaid),
      updatedAt: new Date(),
      ...(fullyPaid && {
        status: "resolved" as const,
        isEscalated: false,
        resolvedAt: new Date(),
        statusChangedAt: new Date(),
      }),
    };
    const updated = await updateCaseById(scope, caseId, values, tx);
    // A case resolved by this payment is no longer open and is not rescored.
    const probability = (
      await scoreCasesInTx(existing.enterpriseOrgId, [caseId], tx)
    ).get(caseId);

    await recordActivity(
      {
        user,
        enterpriseOrgId: existing.enterpriseOrgId,
        action: "payment",
        entityType: "payment",
        entityId: payment.id,
        entityName: existing.caseNumber,
        description: `Recorded a payment of ${fromCents(amount)} on case ${existing.caseNumber}`,
        oldValues: { paidAmount: fromCents(paid), recoveryProbability: existing.recoveryProbability },
        newValues: {
          caseId,
          amount: fromCents(amount),
          paidAmount: fromCents(newPaid),
          method: input.paymentMethod,
          ...(probability !== undefined && { recoveryProbability: probability }),
        },
      },
      tx
    );
    if (fullyPaid) {
      await recordActivity(
        {
          user,
          enterpriseOrgId: existing.enterpriseOrgId,
          action: "resolve",
          entityType: "case",
          entityId: caseId,
          entityName: existing.caseNumber,
          description: `Case ${existing.caseNumber} resolved automatically: fully paid`,
          oldValues: { status: existing.status },
          newValues: { status: "resolved", automatic: true },
        },
        tx
      );
    }

    return {
      payment: toPaymentDto({ ...payment, recordedByUser: user }),
      updated: { ...updated, recoveryProbability: probability ?? updated.recoveryProbability },
    };
  });

  // The case as this payment left it, with the engine's new rank (another
  // payment may have committed since; its effect is not reported here).
  await rerankAfterCommit(result.updated.enterpriseOrgId);
  const after = await findCaseById(scope, caseId);
  return {
    payment: result.payment,
    case: await toScopedCaseDto(scope, {
      ...result.updated,
      priorityScore: after?.priorityScore ?? result.updated.priorityScore,
      priority: after?.priority ?? result.updated.priority,
    }),
  };
}
