// Prediction accuracy panel (docs/PLAN.md section 6, "Prediction
// accuracy"): predicted vs actual recovery by probability band, over the
// final cases of the enterprise that have an allocation decision made when
// the model had at least ACCURACY_MIN_TRAINING_CASES final cases to learn from.
import { ACCURACY_MIN_TRAINING_CASES, accuracyBands, trainingCountsAt } from "@/server/engine/metrics";
import { RECOVERED_SHARE } from "@/server/engine/model";
import { finishedAtOf } from "@/server/engine/sla";
import { listFinalCaseDates, listFirstPredictionsOfFinalCases } from "@/server/repositories/engine.repository";
import { scoped } from "@/server/repositories/scope";
import { toCents } from "@/server/money";
import type { AuthUser } from "./auth.service";

export const ACCURACY_METHOD =
  "Each final case is scored with the recovery probability recorded when it was allocated " +
  "(its first allocation decision), so the prediction never saw the outcome. For the seeded " +
  "history, that probability was computed only from the cases that were already final before " +
  `the case's allocation date. Predictions made when fewer than ${ACCURACY_MIN_TRAINING_CASES} ` +
  "cases had finished are left out (cold start). Recovered means closed with at least " +
  `${Math.round(RECOVERED_SHARE * 100)}% of the overdue amount paid; written-off cases count as not recovered.`;

export async function getPredictionAccuracy(admin: AuthUser) {
  const scope = scoped(admin);
  const [rows, finals] = await Promise.all([listFirstPredictionsOfFinalCases(scope), listFinalCaseDates(scope)]);
  const finishedAt = finals.flatMap((c) => {
    const at = finishedAtOf({ ...c, priority: "medium", assignedAt: null, firstContactAt: null, slaExtensionHours: 0 }) ?? c.updatedAt;
    return at ? [at.getTime()] : [];
  });
  const trainedOn = trainingCountsAt(finishedAt, rows.map((r) => (r.decidedAt ?? new Date(0)).getTime()));
  const kept = rows.filter((_, i) => trainedOn[i]! >= ACCURACY_MIN_TRAINING_CASES);
  const result = accuracyBands(
    kept.map((r) => ({
      predicted: Number(r.probability),
      recovered: r.status === "closed" && toCents(r.paidAmount) >= RECOVERED_SHARE * toCents(r.overdueAmount),
    }))
  );
  return {
    ...result,
    excludedColdStart: rows.length - kept.length,
    minTrainingCases: ACCURACY_MIN_TRAINING_CASES,
    method: ACCURACY_METHOD,
  };
}
