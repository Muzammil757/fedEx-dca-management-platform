import { db } from "@/lib/db";
import type { AllocationDecision, NewCase } from "@/lib/db/schema";
import { isOpenStatus, stageFor } from "@/lib/workflow/case-workflow";
import {
  allocateBatch,
  noAgencyReason,
  pickAgency,
  scoreAgencies,
  type AgencyInput,
  type AgencyScore,
  type AllocationCase,
} from "@/server/engine/allocation";
import type { EngineModel } from "@/server/engine/model";
import { segmentOf } from "@/server/engine/segments";
import { badRequest, conflict, invalidTransition, notFound } from "@/server/errors";
import {
  insertAllocationDecisions,
  listAllocationDecisions,
} from "@/server/repositories/allocation-decisions.repository";
import {
  findCaseById,
  findCaseForUpdate,
  updateCaseById,
} from "@/server/repositories/cases.repository";
import {
  listAgenciesWithLoad,
  listOpenCasesForScoring,
  lockAgencyWithLoad,
  type AgencyLoadRow,
  type ScoringRow,
} from "@/server/repositories/engine.repository";
import { enterpriseScope, scoped, type Scope } from "@/server/repositories/scope";
import type { Tx } from "@/server/repositories/types";
import type { AllocateInput, BatchAllocateInput } from "@/server/validation/allocation";
import type { AuthUser } from "./auth.service";
import { recordActivity } from "./audit.service";
import { notify } from "./notifications.service";
import { toPersonRef } from "./mappers";
import { toScopedCaseDto } from "./case-dto";
import {
  ageingAt,
  loadModel,
  outstandingCents,
  rerankAfterCommit,
  scoreCasesInTx,
} from "./scoring.service";

// ============================================
// Allocation (docs/PLAN.md 5.3, 5.4 and "Engine decisions" > Allocation):
// - auto: unassigned cases only; the best-fit active agency under its cap;
// - override: any agency the admin picks, with a reason. Paused and
//   terminated agencies are refused (409); flagged or full ones are allowed;
// - unassign: allocated cases only, with a reason.
// Every auto or override decision stores the engine's full score table in
// allocation_decisions, so the audit shows the recommendation next to the
// choice. Admin only (the routes check the role).
// ============================================

const REFUSED_FOR_OVERRIDE = new Set(["paused", "terminated"]);

function toAgencyInput(row: AgencyLoadRow): AgencyInput {
  return {
    id: row.id,
    name: row.agencyName,
    status: row.status ?? "active",
    maxActiveCases: row.maxActiveCases,
    load: Number(row.load),
    specializations: row.specializations,
  };
}

function toAllocationCase(row: ScoringRow, now: Date): AllocationCase {
  return {
    id: row.id,
    caseNumber: row.caseNumber,
    priorityScore: row.priorityScore,
    segmentKey: segmentOf({
      amountCents: outstandingCents(row),
      ageingDays: ageingAt(row, now),
      riskLevel: row.riskLevel,
    }).key,
    customerSegment: row.customerSegment,
  };
}

// SLA facts that start again with a new agency: its clocks run from this
// allocation, with no first contact, extension or review flag yet.
const freshSla = (now: Date): Partial<NewCase> => ({
  firstContactAt: null,
  slaExtensionHours: 0,
  reviewFlaggedAt: null,
  reviewReason: null,
  statusChangedAt: now,
});

// The case moves to the agency: a new agency starts without an agent and
// has to make first contact again (docs/PLAN.md section 6).
function allocatedValues(agencyId: string, admin: AuthUser, stage: NewCase["stage"], now: Date): Partial<NewCase> {
  return {
    dcaAgencyId: agencyId,
    assignedAgentId: null,
    assignedBy: admin.id,
    assignedAt: now,
    status: "allocated",
    stage: stageFor("allocated", stage ?? null),
    isEscalated: false,
    updatedAt: now,
    ...freshSla(now),
  };
}

type DecisionWithNames = AllocationDecision & {
  chosenAgency?: { id: string; agencyName: string } | null;
  decidedByUser?: Parameters<typeof toPersonRef>[0];
};

export function toDecisionDto(d: DecisionWithNames) {
  return {
    id: d.id,
    caseId: d.caseId,
    method: d.method,
    chosenAgencyId: d.chosenAgencyId,
    chosenAgencyName: d.chosenAgency?.agencyName ?? null,
    scores: d.scores as AgencyScore[],
    recoveryProbability: d.recoveryProbability,
    priorityScore: d.priorityScore,
    reason: d.reason,
    batchId: d.batchId,
    decidedBy: toPersonRef(d.decidedByUser),
    createdAt: (d.createdAt ?? new Date()).toISOString(),
  };
}

// A freshly inserted decision, with the names the DTO shows (the chosen
// agency's name comes from its row in the score table).
function withNames(d: AllocationDecision, admin: AuthUser): DecisionWithNames {
  const chosen = (d.scores as AgencyScore[]).find((s) => s.agencyId === d.chosenAgencyId);
  return {
    ...d,
    chosenAgency: chosen ? { id: chosen.agencyId, agencyName: chosen.agencyName } : null,
    decidedByUser: admin,
  };
}

// Auto: the best eligible agency, confirmed under its row lock. If the
// locked row differs from what was scored (another allocation changed its
// load meanwhile), the table is rescored with the fresh values and the
// best is tried again. Locked rows stay locked until commit, so a second
// look at the same agency always matches.
async function chooseAuto(
  model: EngineModel,
  engineCase: AllocationCase,
  agencies: AgencyInput[],
  engineScope: Scope,
  tx: Tx
): Promise<{ scores: AgencyScore[]; chosen: AgencyScore | null }> {
  let current = agencies;
  for (let attempt = 0; attempt <= 2 * agencies.length; attempt += 1) {
    const scores = scoreAgencies(model, engineCase, current);
    const best = pickAgency(scores);
    if (!best) return { scores, chosen: null };
    const locked = await lockAgencyWithLoad(engineScope, best.agencyId, tx);
    const fresh = locked ? toAgencyInput(locked) : null;
    if (
      fresh &&
      fresh.status === best.status &&
      fresh.load === best.load &&
      fresh.maxActiveCases === best.capacity
    ) {
      return { scores, chosen: best };
    }
    current = fresh
      ? current.map((a) => (a.id === fresh.id ? fresh : a))
      : current.filter((a) => a.id !== best.agencyId);
  }
  return { scores: scoreAgencies(model, engineCase, current), chosen: null };
}

// ============================================
// ONE CASE (POST /api/cases/:id/allocate)
// ============================================
export async function allocateCase(admin: AuthUser, caseId: string, input: AllocateInput) {
  const scope = scoped(admin);
  const now = new Date();

  const result = await db.transaction(async (tx) => {
    const existing = await findCaseForUpdate(scope, caseId, tx);
    if (!existing) throw notFound("Case not found");

    if (input.mode === "unassign") {
      if (existing.status !== "allocated") {
        throw invalidTransition("Only an allocated case without contact can be unassigned");
      }
      const updated = await updateCaseById(
        scope,
        caseId,
        {
          dcaAgencyId: null,
          assignedAgentId: null,
          assignedBy: null,
          assignedAt: null,
          status: "unassigned",
          stage: stageFor("unassigned", existing.stage),
          isEscalated: false,
          updatedAt: now,
          ...freshSla(now),
        },
        tx
      );
      await scoreCasesInTx(existing.enterpriseOrgId, [caseId], tx, now);
      await recordActivity(
        {
          user: admin,
          enterpriseOrgId: existing.enterpriseOrgId,
          action: "unassign",
          entityType: "case",
          entityId: caseId,
          entityName: existing.caseNumber,
          description: `Unassigned case ${existing.caseNumber}`,
          oldValues: { status: existing.status, dcaAgencyId: existing.dcaAgencyId },
          newValues: { status: "unassigned", dcaAgencyId: null, reason: input.reason },
        },
        tx
      );
      return { enterpriseOrgId: existing.enterpriseOrgId, decision: null, allocated: false, reason: null, updated };
    }

    if (!isOpenStatus(existing.status)) {
      throw invalidTransition(`A ${existing.status} case cannot be allocated`);
    }
    if (input.mode === "auto" && existing.status !== "unassigned") {
      throw invalidTransition(
        "Auto-allocation applies only to unassigned cases; re-allocating needs an agency and a reason"
      );
    }

    const engineScope = enterpriseScope(existing.enterpriseOrgId);
    const [row] = await listOpenCasesForScoring(engineScope, tx, { caseIds: [caseId] });
    const model = await loadModel(engineScope, tx, now);
    const agencies = (await listAgenciesWithLoad(engineScope, tx)).map(toAgencyInput);
    const engineCase = toAllocationCase(row, now);

    let scores: AgencyScore[];
    let chosenId: string | null;
    let reason: string | null;
    if (input.mode === "auto") {
      const auto = await chooseAuto(model, engineCase, agencies, engineScope, tx);
      scores = auto.scores;
      chosenId = auto.chosen?.agencyId ?? null;
      reason = auto.chosen ? null : noAgencyReason(scores);
    } else {
      const target = agencies.find((a) => a.id === input.agencyId);
      if (!target) throw badRequest("DCA agency not found");
      if (REFUSED_FOR_OVERRIDE.has(target.status)) {
        throw conflict(`${target.name} is ${target.status}; cases cannot be allocated to it`);
      }
      if (existing.dcaAgencyId === target.id) {
        throw conflict(`Case ${existing.caseNumber} is already allocated to ${target.name}`);
      }
      scores = scoreAgencies(model, engineCase, agencies);
      chosenId = target.id;
      reason = input.reason;
    }

    const [decision] = await insertAllocationDecisions(
      [
        {
          caseId,
          enterpriseOrgId: existing.enterpriseOrgId,
          chosenAgencyId: chosenId,
          method: input.mode,
          scores,
          recoveryProbability: row.recoveryProbability,
          priorityScore: row.priorityScore,
          reason,
          decidedBy: admin.id,
        },
      ],
      tx
    );

    if (!chosenId) {
      await recordActivity(
        {
          user: admin,
          enterpriseOrgId: existing.enterpriseOrgId,
          action: "allocation_skipped",
          entityType: "case",
          entityId: caseId,
          entityName: existing.caseNumber,
          description: `Case ${existing.caseNumber} was not allocated. ${reason}`,
          newValues: { decisionId: decision.id, method: "auto", reason },
        },
        tx
      );
      return { enterpriseOrgId: existing.enterpriseOrgId, decision, allocated: false, reason, updated: existing };
    }

    const chosen = scores.find((s) => s.agencyId === chosenId)!;
    const updated = await updateCaseById(scope, caseId, allocatedValues(chosenId, admin, existing.stage, now), tx);
    await scoreCasesInTx(existing.enterpriseOrgId, [caseId], tx, now);
    await notify(
      {
        enterpriseOrgId: existing.enterpriseOrgId,
        roles: ["dca_manager"],
        type: "allocation",
        caseRef: { id: caseId, dcaAgencyId: chosenId, assignedAgentId: null },
        message: `Case ${existing.caseNumber} was allocated to your agency`,
      },
      tx
    );
    await recordActivity(
      {
        user: admin,
        enterpriseOrgId: existing.enterpriseOrgId,
        action: "assign",
        entityType: "case",
        entityId: caseId,
        entityName: existing.caseNumber,
        description:
          input.mode === "auto"
            ? `Allocated case ${existing.caseNumber} to ${chosen.agencyName} (best fit ${chosen.fit})`
            : `Allocated case ${existing.caseNumber} to ${chosen.agencyName} by override`,
        oldValues: { status: existing.status, dcaAgencyId: existing.dcaAgencyId },
        newValues: {
          status: "allocated",
          dcaAgencyId: chosenId,
          method: input.mode,
          decisionId: decision.id,
          fit: chosen.fit,
          recommendedAgencyId: pickAgency(scores)?.agencyId ?? null,
          ...(input.mode === "override" && { reason: input.reason }),
        },
      },
      tx
    );
    return { enterpriseOrgId: existing.enterpriseOrgId, decision, allocated: true, reason: null, updated };
  });

  await rerankAfterCommit(result.enterpriseOrgId);
  const after = await findCaseById(scope, caseId);
  return {
    allocated: result.allocated,
    reason: result.reason,
    decision: result.decision ? toDecisionDto(withNames(result.decision, admin)) : null,
    case: await toScopedCaseDto(scope, after ?? result.updated),
  };
}

// ============================================
// BATCH (POST /api/allocations/batch): every unassigned case of the
// enterprise, or the given ones, in one transaction. The cases are locked
// first, then the active agencies, both in id order; cases are handled by
// priority score, then case number (src/server/engine/allocation.ts).
// ============================================
export async function batchAllocate(admin: AuthUser, input: BatchAllocateInput) {
  const scope = scoped(admin);
  const now = new Date();
  const batchId = crypto.randomUUID();

  const report = await db.transaction(async (tx) => {
    const rows = await listOpenCasesForScoring(scope, tx, {
      caseIds: input.caseIds,
      statuses: ["unassigned"],
      lock: true,
    });
    const found = new Set(rows.map((r) => r.id));
    const skipped = (input.caseIds ?? [])
      .filter((id) => !found.has(id))
      .map((caseId) => ({ caseId, reason: "Not an unassigned case of this enterprise" }));
    if (rows.length === 0) {
      return { batchId: null, allocated: [], unallocated: [], skipped };
    }

    const engineScope = enterpriseScope(admin.orgId);
    // Lock the eligible agencies, then read every agency (loads counted
    // after the locks) for the full score table.
    await listAgenciesWithLoad(engineScope, tx, { lockStatus: "active" });
    const agencies = (await listAgenciesWithLoad(engineScope, tx)).map(toAgencyInput);
    const model = await loadModel(engineScope, tx, now);
    const results = allocateBatch(model, rows.map((r) => toAllocationCase(r, now)), agencies);
    const rowById = new Map(rows.map((r) => [r.id, r]));

    const decisions = await insertAllocationDecisions(
      results.map((r) => ({
        caseId: r.caseId,
        enterpriseOrgId: admin.orgId,
        chosenAgencyId: r.chosenAgencyId,
        method: "auto" as const,
        scores: r.scores,
        recoveryProbability: rowById.get(r.caseId)!.recoveryProbability,
        priorityScore: rowById.get(r.caseId)!.priorityScore,
        reason: r.reason,
        batchId,
        decidedBy: admin.id,
      })),
      tx
    );
    const decisionByCase = new Map(decisions.map((d) => [d.caseId, d]));

    const allocated = [];
    const unallocated = [];
    for (const r of results) {
      const row = rowById.get(r.caseId)!;
      if (!r.chosenAgencyId) {
        unallocated.push({ caseId: r.caseId, caseNumber: row.caseNumber, reason: r.reason });
        continue;
      }
      const chosen = r.scores.find((s) => s.agencyId === r.chosenAgencyId)!;
      await updateCaseById(scope, r.caseId, allocatedValues(r.chosenAgencyId, admin, "initial_contact", now), tx);
      await recordActivity(
        {
          user: admin,
          action: "assign",
          entityType: "case",
          entityId: r.caseId,
          entityName: row.caseNumber,
          description: `Allocated case ${row.caseNumber} to ${chosen.agencyName} (batch, best fit ${chosen.fit})`,
          oldValues: { status: "unassigned", dcaAgencyId: null },
          newValues: {
            status: "allocated",
            dcaAgencyId: r.chosenAgencyId,
            method: "auto",
            decisionId: decisionByCase.get(r.caseId)!.id,
            batchId,
            fit: chosen.fit,
          },
        },
        tx
      );
      allocated.push({
        caseId: r.caseId,
        caseNumber: row.caseNumber,
        agencyId: r.chosenAgencyId,
        agencyName: chosen.agencyName,
        fit: chosen.fit,
      });
    }
    await scoreCasesInTx(admin.orgId, allocated.map((a) => a.caseId), tx, now);

    // One notification per agency for the whole batch.
    const perAgency = new Map<string, number>();
    for (const a of allocated) perAgency.set(a.agencyId, (perAgency.get(a.agencyId) ?? 0) + 1);
    for (const [agencyId, count] of perAgency) {
      await notify(
        {
          enterpriseOrgId: admin.orgId,
          roles: ["dca_manager"],
          type: "allocation",
          agencyId,
          message: `${count} case(s) were allocated to your agency (batch allocation)`,
        },
        tx
      );
    }

    await recordActivity(
      {
        user: admin,
        action: "batch_allocate",
        entityType: "allocation_batch",
        entityId: batchId,
        entityName: `Batch of ${rows.length}`,
        description: `Batch allocation: ${allocated.length} of ${rows.length} case(s) allocated`,
        newValues: {
          batchId,
          considered: rows.length,
          allocated: allocated.length,
          unallocated: unallocated.length,
          skipped: skipped.length,
        },
      },
      tx
    );
    return { batchId, allocated, unallocated, skipped };
  });

  if (report.batchId) await rerankAfterCommit(admin.orgId);
  return report;
}

// ============================================
// WHY THIS DCA? (GET /api/cases/:id/allocation): the case's decisions with
// their score tables, newest first, and for an open case a live preview:
// how every agency scores for it now and which one auto-allocation would
// pick. The preview reads only; nothing is locked or stored. Admin only.
// ============================================
export type AllocationPreview = {
  scores: AgencyScore[];
  recommendedAgencyId: string | null;
  // Why no agency would be picked; null when one would.
  reason: string | null;
};

export async function getAllocationDecisions(admin: AuthUser, caseId: string) {
  const scope = scoped(admin);
  const existing = await findCaseById(scope, caseId);
  if (!existing) throw notFound("Case not found");
  const decisions = (await listAllocationDecisions(scope, caseId)).map(toDecisionDto);

  let preview: AllocationPreview | null = null;
  if (isOpenStatus(existing.status)) {
    const now = new Date();
    const engineScope = enterpriseScope(existing.enterpriseOrgId);
    const [row] = await listOpenCasesForScoring(engineScope, db, { caseIds: [caseId] });
    if (row) {
      const model = await loadModel(engineScope, db, now);
      const agencies = (await listAgenciesWithLoad(engineScope, db)).map(toAgencyInput);
      const scores = scoreAgencies(model, toAllocationCase(row, now), agencies);
      const best = pickAgency(scores);
      preview = {
        scores,
        recommendedAgencyId: best?.agencyId ?? null,
        reason: best ? null : noAgencyReason(scores),
      };
    }
  }
  return { decisions, preview };
}
