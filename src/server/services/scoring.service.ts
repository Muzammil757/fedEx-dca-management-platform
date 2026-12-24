import { db } from "@/lib/db";
import { isOpenStatus } from "@/lib/workflow/case-workflow";
import { notFound } from "@/server/errors";
import { buildModel, type EngineModel, type HistoricalCase } from "@/server/engine/model";
import {
  countFailedStreak,
  countRecentPromises,
  predictRecovery,
  type ContactInput,
  type ProbabilityExplanation,
} from "@/server/engine/probability";
import { isSlaAtRisk, rankCases, rawPriority, urgency } from "@/server/engine/priority";
import { daysBetween } from "@/server/engine/segments";
import { finishedAtOf } from "@/server/engine/sla";
import { toCents } from "@/server/money";
import { findCaseById } from "@/server/repositories/cases.repository";
import {
  listContactsOfCases,
  listOpenCasesForScoring,
  listTrainingCases,
  lockEnterpriseRanking,
  setCaseProbability,
  setCaseRank,
  type ScoringRow,
} from "@/server/repositories/engine.repository";
import { listEnterpriseOrgIds } from "@/server/repositories/organizations.repository";
import { enterpriseScope, scoped, type Scope } from "@/server/repositories/scope";
import type { Executor, Tx } from "@/server/repositories/types";
import type { AuthUser } from "./auth.service";
import { recordActivity, recordSystemActivity } from "./audit.service";
import { loadPolicyLookup, slaInputOf, slaOfRow, type PolicyLookup } from "./sla-context";

// ============================================
// Scoring (docs/PLAN.md section 5, "Engine decisions" > Recompute):
// - an event (case created, import, contact, payment, allocation) calls
//   scoreCasesInTx inside its own transaction to update that case's
//   probability;
// - right after commit it calls rerankAfterCommit, which recomputes the
//   percentiles from the stored columns under a per-enterprise advisory
//   lock and updates only the cases whose score or label changed;
// - recomputeEnterprise recomputes everything (POST /api/engine/recompute,
//   npm run engine:recompute).
// The engine reads with enterpriseScope: the whole enterprise's history,
// never returned to the caller.
// ============================================

// Ageing in days from the due date; 0 for a case without one.
export function ageingAt(row: { dueDate: string | null }, at: Date): number {
  return row.dueDate ? daysBetween(row.dueDate, at) : 0;
}

// The scope's enterprise policies (engine scopes are enterprise scopes).
export const enginePolicies = (scope: Scope, executor: Executor): Promise<PolicyLookup> =>
  loadPolicyLookup(scope, [{ enterpriseOrgId: scope.user.orgId }], executor);

export const outstandingCents = (row: { overdueAmount: string; paidAmount: string | null }) =>
  Math.max(0, toCents(row.overdueAmount) - toCents(row.paidAmount));

const toDecimal = (probability: number) => probability.toFixed(4);

// Final cases -> model. Ageing is measured at allocation (created_at if the
// case was never allocated). The SLA outcome comes from the policies
// (src/server/engine/sla.ts); a case finished when it was resolved or
// written off.
export async function loadModel(scope: Scope, executor: Executor, now: Date): Promise<EngineModel> {
  const [rows, policies] = await Promise.all([listTrainingCases(scope, executor), enginePolicies(scope, executor)]);
  const history: HistoricalCase[] = rows.map((row) => {
    const allocatedAt = row.assignedAt ?? row.createdAt ?? now;
    return {
      status: row.status as HistoricalCase["status"],
      overdueCents: toCents(row.overdueAmount),
      paidCents: toCents(row.paidAmount),
      ageingDays: ageingAt(row, allocatedAt),
      riskLevel: row.riskLevel,
      agencyId: row.dcaAgencyId,
      slaBreached: slaOfRow(row, policies, now).status === "breached",
      finishedAt: finishedAtOf(slaInputOf(row)) ?? row.updatedAt ?? allocatedAt,
    };
  });
  return buildModel(history, now);
}

async function predict(
  scope: Scope,
  model: EngineModel,
  rows: readonly ScoringRow[],
  executor: Executor,
  now: Date
): Promise<Map<string, ProbabilityExplanation>> {
  const contacts = await listContactsOfCases(scope, rows.map((r) => r.id), executor);
  const byCase = new Map<string, ContactInput[]>();
  for (const c of contacts) {
    const list = byCase.get(c.caseId) ?? [];
    list.push({ outcome: c.outcome, attemptedAt: c.attemptedAt });
    byCase.set(c.caseId, list);
  }
  return new Map(
    rows.map((row) => {
      const own = byCase.get(row.id) ?? [];
      return [
        row.id,
        predictRecovery(model, {
          outstandingCents: outstandingCents(row),
          ageingDays: ageingAt(row, now),
          riskLevel: row.riskLevel,
          creditScore: row.creditScore,
          promises: countRecentPromises(own, now),
          failedStreak: countFailedStreak(own),
        }),
      ];
    })
  );
}

// "SLA at risk" for the priority uses the computed SLA status.
function rank(rows: readonly ScoringRow[], probabilities: Map<string, string>, now: Date, policies: PolicyLookup) {
  return rankCases(
    rows.map((row) => ({
      id: row.id,
      probability: Number(probabilities.get(row.id) ?? row.recoveryProbability ?? 0),
      outstandingCents: outstandingCents(row),
      ageingDays: ageingAt(row, now),
      slaStatus: slaOfRow(row, policies, now).status,
    }))
  );
}

// ============================================
// EVENT: update the probability of the given open cases inside the
// event's transaction (it sees the event's own writes). Returns the new
// values by case id; closed and unknown cases are skipped.
// ============================================
export async function scoreCasesInTx(
  enterpriseOrgId: string,
  caseIds: readonly string[],
  tx: Tx,
  now = new Date()
): Promise<Map<string, string>> {
  const scope = enterpriseScope(enterpriseOrgId);
  const rows = await listOpenCasesForScoring(scope, tx, { caseIds });
  const result = new Map<string, string>();
  if (rows.length === 0) return result;

  const model = await loadModel(scope, tx, now);
  const predictions = await predict(scope, model, rows, tx, now);
  for (const row of rows) {
    const value = toDecimal(predictions.get(row.id)!.probability);
    await setCaseProbability(scope, row.id, value, tx);
    result.set(row.id, value);
  }
  return result;
}

// ============================================
// RE-RANK: percentiles from the stored probabilities, one enterprise at a
// time. A case without a probability yet (e.g. created before the first
// recompute) is scored first. Rows are updated in id order, the same order
// batch allocation locks them in.
// ============================================
export async function rerank(enterpriseOrgId: string, now = new Date()) {
  return db.transaction(async (tx) => {
    await lockEnterpriseRanking(enterpriseOrgId, tx);
    const scope = enterpriseScope(enterpriseOrgId);
    const rows = await listOpenCasesForScoring(scope, tx);

    const probabilities = new Map<string, string>();
    const unscored = rows.filter((row) => row.recoveryProbability === null);
    if (unscored.length > 0) {
      const model = await loadModel(scope, tx, now);
      const predictions = await predict(scope, model, unscored, tx, now);
      for (const row of unscored) {
        const value = toDecimal(predictions.get(row.id)!.probability);
        await setCaseProbability(scope, row.id, value, tx);
        probabilities.set(row.id, value);
      }
    }

    const ranked = rank(rows, probabilities, now, await enginePolicies(scope, tx));
    let changed = 0;
    for (const row of rows) {
      const { score, label } = ranked.get(row.id)!;
      if (score !== row.priorityScore || label !== row.priority) {
        await setCaseRank(scope, row.id, { priorityScore: score, priority: label }, tx);
        changed += 1;
      }
    }
    return { openCases: rows.length, ranksChanged: changed };
  });
}

// After an event has committed. A failure here does not undo the event, so
// it is logged instead of failing the request; the next re-rank or a full
// recompute brings the ranks up to date.
export async function rerankAfterCommit(enterpriseOrgId: string): Promise<void> {
  try {
    await rerank(enterpriseOrgId);
  } catch (error) {
    console.error(`Re-rank failed for enterprise ${enterpriseOrgId}:`, error);
  }
}

// ============================================
// FULL RECOMPUTE: every open case's probability and rank in one
// transaction, with the case rows locked; one audit row. `actor` is null
// when run from npm run engine:recompute.
// ============================================
export type RecomputeSummary = {
  enterpriseOrgId: string;
  trainingCases: number;
  openCases: number;
  probabilitiesChanged: number;
  ranksChanged: number;
};

export async function recomputeEnterprise(
  enterpriseOrgId: string,
  actor: AuthUser | null,
  now = new Date(),
  // Who the audit row names when there is no signed-in actor.
  systemLabel = "npm run engine:recompute"
): Promise<RecomputeSummary> {
  return db.transaction(async (tx) => {
    await lockEnterpriseRanking(enterpriseOrgId, tx);
    const scope = enterpriseScope(enterpriseOrgId);
    const rows = await listOpenCasesForScoring(scope, tx, { lock: true });
    const model = await loadModel(scope, tx, now);
    const predictions = await predict(scope, model, rows, tx, now);

    const probabilities = new Map<string, string>();
    let probabilitiesChanged = 0;
    for (const row of rows) {
      const value = toDecimal(predictions.get(row.id)!.probability);
      probabilities.set(row.id, value);
      if (row.recoveryProbability === null || Number(row.recoveryProbability) !== Number(value)) {
        await setCaseProbability(scope, row.id, value, tx);
        probabilitiesChanged += 1;
      }
    }

    const ranked = rank(rows, probabilities, now, await enginePolicies(scope, tx));
    let ranksChanged = 0;
    for (const row of rows) {
      const { score, label } = ranked.get(row.id)!;
      if (score !== row.priorityScore || label !== row.priority) {
        await setCaseRank(scope, row.id, { priorityScore: score, priority: label }, tx);
        ranksChanged += 1;
      }
    }

    const summary: RecomputeSummary = {
      enterpriseOrgId,
      trainingCases: model.global.n,
      openCases: rows.length,
      probabilitiesChanged,
      ranksChanged,
    };
    const description = `Recomputed recovery probability and priority for ${rows.length} open case(s) from ${model.global.n} final case(s)`;
    const audit = {
      action: "recompute" as const,
      entityType: "engine" as const,
      description,
      newValues: { ...summary },
    };
    if (actor) {
      await recordActivity({ user: actor, ...audit }, tx);
    } else {
      await recordSystemActivity(
        { ...audit, enterpriseOrgId, actorLabel: systemLabel },
        tx
      );
    }
    return summary;
  });
}

// Every enterprise, one transaction each (npm run engine:recompute).
export async function recomputeAllEnterprises(): Promise<RecomputeSummary[]> {
  const summaries: RecomputeSummary[] = [];
  for (const id of await listEnterpriseOrgIds()) {
    summaries.push(await recomputeEnterprise(id, null));
  }
  return summaries;
}

// ============================================
// EXPLANATION (GET /api/cases/:id/score): anyone who can see the case.
// The stored values, and for an open case how its probability and priority
// come about, computed now from the same inputs.
// ============================================
export async function explainCaseScore(user: AuthUser, caseId: string) {
  const found = await findCaseById(scoped(user), caseId);
  if (!found) throw notFound("Case not found");

  const stored = {
    caseId: found.id,
    caseNumber: found.caseNumber,
    status: found.status,
    recoveryProbability: found.recoveryProbability,
    priorityScore: found.priorityScore,
    priority: found.priority,
  };
  if (!isOpenStatus(found.status)) {
    return { ...stored, open: false, probability: null, priorityFactors: null };
  }

  const now = new Date();
  const scope = enterpriseScope(found.enterpriseOrgId);
  const [row] = await listOpenCasesForScoring(scope, db, { caseIds: [caseId] });
  if (!row) return { ...stored, open: false, probability: null, priorityFactors: null };
  const model = await loadModel(scope, db, now);
  const probability = (await predict(scope, model, [row], db, now)).get(caseId)!;

  const ageingDays = ageingAt(row, now);
  const slaStatus = slaOfRow(row, await enginePolicies(scope, db), now).status;
  const slaAtRisk = isSlaAtRisk(slaStatus);
  const priorityFactors = {
    probability: probability.probability,
    outstandingAmount: (outstandingCents(row) / 100).toFixed(2),
    ageingDays,
    slaStatus,
    slaAtRisk,
    urgency: Number(urgency(ageingDays, slaAtRisk).toFixed(4)),
    raw: Number(
      rawPriority({
        id: row.id,
        probability: probability.probability,
        outstandingCents: outstandingCents(row),
        ageingDays,
        slaStatus,
      }).toFixed(2)
    ),
  };
  return { ...stored, open: true, probability, priorityFactors };
}
