import { db } from "@/lib/db";
import type { NewCase } from "@/lib/db/schema";
import type { TimelineItem } from "@/lib/data/types";
import {
  REACHED_OUTCOMES,
  isOpenStatus,
  stageFor,
} from "@/lib/workflow/case-workflow";
import { conflict, forbidden, notFound } from "@/server/errors";
import { listCaseAuditRows } from "@/server/repositories/activity-logs.repository";
import { insertCaseNote, listCaseNotes } from "@/server/repositories/case-notes.repository";
import {
  findCaseById,
  findCaseForUpdate,
  updateCaseById,
} from "@/server/repositories/cases.repository";
import {
  insertContactAttempt,
  listContactAttempts,
} from "@/server/repositories/contact-attempts.repository";
import { listPayments } from "@/server/repositories/payments.repository";
import { scoped, type Scope } from "@/server/repositories/scope";
import type {
  CreateContactInput,
  CreateNoteInput,
} from "@/server/validation/case-activity";
import { isDcaUser, type AuthUser } from "./auth.service";
import { recordActivity } from "./audit.service";
import { toContactDto, toNoteDto, toPaymentDto, toPersonRef } from "./mappers";
import { rerankAfterCommit, scoreCasesInTx } from "./scoring.service";

// Child rows are reached only through a case the user may see: a case
// outside the scope is 404, and the child queries are scoped as well.
async function visibleCase(scope: Scope, caseId: string) {
  const found = await findCaseById(scope, caseId);
  if (!found) throw notFound("Case not found");
  return found;
}

// ============================================
// NOTES: anyone who can see the case; private notes are admin-only
// ============================================
export async function listNotes(user: AuthUser, caseId: string) {
  const scope = scoped(user);
  await visibleCase(scope, caseId);
  return (await listCaseNotes(scope, caseId)).map(toNoteDto);
}

export async function addNote(user: AuthUser, caseId: string, input: CreateNoteInput) {
  if (input.isPrivate && isDcaUser(user)) {
    throw forbidden("Only the enterprise can write private notes");
  }
  const scope = scoped(user);
  const found = await visibleCase(scope, caseId);

  return db.transaction(async (tx) => {
    const note = await insertCaseNote(
      {
        caseId,
        authorId: user.id,
        content: input.content,
        noteType: input.noteType,
        isPrivate: input.isPrivate,
      },
      tx
    );
    await recordActivity(
      {
        user,
        enterpriseOrgId: found.enterpriseOrgId,
        action: "create",
        entityType: "note",
        entityId: note.id,
        entityName: found.caseNumber,
        description: `Added a ${input.isPrivate ? "private " : ""}note to case ${found.caseNumber}`,
        newValues: { caseId, noteType: input.noteType, isPrivate: input.isPrivate },
      },
      tx
    );
    return toNoteDto({ ...note, author: user });
  });
}

// ============================================
// CONTACT ATTEMPTS: logged by the case's agency (its manager or the
// assigned agent) on open cases. The first reached contact moves an
// allocated case to contacted.
// ============================================
export async function listContacts(user: AuthUser, caseId: string) {
  const scope = scoped(user);
  await visibleCase(scope, caseId);
  return (await listContactAttempts(scope, caseId)).map(toContactDto);
}

export async function logContact(user: AuthUser, caseId: string, input: CreateContactInput) {
  if (!isDcaUser(user)) {
    throw forbidden("Only the case's agency logs contact attempts");
  }
  const scope = scoped(user);

  const result = await db.transaction(async (tx) => {
    const existing = await findCaseForUpdate(scope, caseId, tx);
    if (!existing) throw notFound("Case not found");
    if (!isOpenStatus(existing.status)) {
      throw conflict(`Contacts cannot be logged on a ${existing.status} case`);
    }

    const attemptedAt = input.attemptedAt ?? new Date();
    const attempt = await insertContactAttempt(
      {
        caseId,
        agentId: user.id,
        channel: input.channel,
        outcome: input.outcome,
        notes: input.notes ?? null,
        attemptedAt,
      },
      tx
    );

    const reached = (REACHED_OUTCOMES as readonly string[]).includes(input.outcome);
    const firstContact = existing.status === "allocated" && reached;
    // A real conversation takes the case off the agency's review list.
    const clearsReview =
      existing.reviewFlaggedAt !== null && (input.outcome === "reached" || input.outcome === "promise_to_pay");
    const values: Partial<NewCase> = {
      // The first logged contact ends the first-contact SLA window.
      ...(existing.firstContactAt === null && { firstContactAt: attemptedAt }),
      ...(clearsReview && { reviewFlaggedAt: null, reviewReason: null }),
      contactAttempts: (existing.contactAttempts ?? 0) + 1,
      lastContact:
        existing.lastContact && existing.lastContact > attemptedAt
          ? existing.lastContact
          : attemptedAt,
      updatedAt: new Date(),
      ...(firstContact && {
        status: "contacted" as const,
        stage: stageFor("contacted", existing.stage),
        statusChangedAt: new Date(),
      }),
    };
    const updated = await updateCaseById(scope, caseId, values, tx);
    const probability = (
      await scoreCasesInTx(existing.enterpriseOrgId, [caseId], tx)
    ).get(caseId);

    await recordActivity(
      {
        user,
        enterpriseOrgId: existing.enterpriseOrgId,
        action: "contact",
        entityType: "contact_attempt",
        entityId: attempt.id,
        entityName: existing.caseNumber,
        description: `Logged a ${input.channel} with outcome ${input.outcome} on case ${existing.caseNumber}`,
        newValues: {
          caseId,
          channel: input.channel,
          outcome: input.outcome,
          recoveryProbability: probability,
        },
      },
      tx
    );
    if (firstContact) {
      await recordActivity(
        {
          user,
          enterpriseOrgId: existing.enterpriseOrgId,
          action: "status_change",
          entityType: "case",
          entityId: caseId,
          entityName: existing.caseNumber,
          description: `Changed case ${existing.caseNumber} status from allocated to contacted (first contact)`,
          oldValues: { status: existing.status },
          newValues: { status: "contacted", automatic: true },
        },
        tx
      );
    }

    return {
      contact: toContactDto({ ...attempt, agent: user }),
      caseStatus: updated.status,
      enterpriseOrgId: existing.enterpriseOrgId,
      probability: probability ?? null,
    };
  });

  // The caller receives only its own case's new values: the probability
  // this contact produced and the rank after the re-rank.
  await rerankAfterCommit(result.enterpriseOrgId);
  const after = await findCaseById(scope, caseId);
  return {
    contact: result.contact,
    caseStatus: result.caseStatus,
    scores: {
      recoveryProbability: result.probability,
      priorityScore: after?.priorityScore ?? null,
      priority: after?.priority ?? null,
    },
  };
}

// ============================================
// TIMELINE: the case's audit events, notes, contacts and payments, newest
// first. Every source is scoped through the case.
// ============================================
export async function getTimeline(user: AuthUser, caseId: string): Promise<TimelineItem[]> {
  const scope = scoped(user);
  await visibleCase(scope, caseId);

  const [events, notes, contacts, payments] = await Promise.all([
    listCaseAuditRows(scope, caseId),
    listCaseNotes(scope, caseId),
    listContactAttempts(scope, caseId),
    listPayments(scope, caseId),
  ]);

  const items: TimelineItem[] = [
    ...events.map((e) => ({
      id: e.id,
      kind: "event" as const,
      at: (e.createdAt ?? new Date()).toISOString(),
      actor: toPersonRef(e.user),
      summary: e.description ?? e.action,
      details: { action: e.action, ...((e.newValues as Record<string, unknown>) ?? {}) },
    })),
    ...notes.map((n) => {
      const note = toNoteDto(n);
      return {
        id: note.id,
        kind: "note" as const,
        at: note.createdAt,
        actor: note.author,
        summary: note.content,
        details: { noteType: note.noteType, isPrivate: note.isPrivate },
      };
    }),
    ...contacts.map((c) => {
      const contact = toContactDto(c);
      return {
        id: contact.id,
        kind: "contact" as const,
        at: contact.attemptedAt,
        actor: contact.agent,
        summary: `${contact.channel}: ${contact.outcome.replace(/_/g, " ")}`,
        details: { channel: contact.channel, outcome: contact.outcome, notes: contact.notes },
      };
    }),
    ...payments.map((p) => {
      const payment = toPaymentDto(p);
      return {
        id: payment.id,
        kind: "payment" as const,
        at: payment.paymentDate,
        actor: payment.recordedBy,
        summary: `Payment of ${payment.amount}`,
        details: { amount: payment.amount, method: payment.paymentMethod, reference: payment.referenceNumber },
      };
    }),
  ];

  return items.sort((a, b) => b.at.localeCompare(a.at));
}
