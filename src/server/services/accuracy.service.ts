// Prediction accuracy panel (docs/PLAN.md section 6, "Prediction
// accuracy"): predicted vs actual recovery by probability band, over every
// final case of the enterprise that has an allocation decision.
import { accuracyBands } from "@/server/engine/metrics";
import { RECOVERED_SHARE } from "@/server/engine/model";
import { listFirstPredictionsOfFinalCases } from "@/server/repositories/engine.repository";
import { scoped } from "@/server/repositories/scope";
import { toCents } from "@/server/money";
import type { AuthUser } from "./auth.service";

export const ACCURACY_METHOD =
  "Each final case is scored with the recovery probability recorded when it was allocated " +
  "(its first allocation decision), so the prediction never saw the outcome. For the seeded " +
  "history, that probability was computed only from the cases that were already final before " +
  "the case's allocation date. Recovered means closed with at least " +
  `${Math.round(RECOVERED_SHARE * 100)}% of the overdue amount paid; written-off cases count as not recovered.`;

export async function getPredictionAccuracy(admin: AuthUser) {
  const rows = await listFirstPredictionsOfFinalCases(scoped(admin));
  const inputs = rows.map((r) => ({
    predicted: Number(r.probability),
    recovered: r.status === "closed" && toCents(r.paidAmount) >= RECOVERED_SHARE * toCents(r.overdueAmount),
  }));
  const result = accuracyBands(inputs);
  return { ...result, method: ACCURACY_METHOD };
}
