// Priority score (docs/PLAN.md 5.2):
//   raw     = p × outstanding × urgency
//   urgency = min(2, 1 + ageingDays / 90) × (1.5 if SLA at risk or breached)
// The score is the percentile (0–100) of the raw value among the
// enterprise's open cases; the label comes from the score.

export type PriorityLabel = "critical" | "high" | "medium" | "low";

export const SLA_RISK_MULTIPLIER = 1.5;

export type PriorityInput = {
  id: string;
  probability: number;
  outstandingCents: number;
  ageingDays: number;
  // 'on-track' | 'at-risk' | 'breached'
  slaStatus: string | null;
};

export type RankedCase = {
  raw: number;
  urgency: number;
  slaAtRisk: boolean;
  score: number;
  label: PriorityLabel;
};

export const isSlaAtRisk = (slaStatus: string | null) =>
  slaStatus === "at-risk" || slaStatus === "breached";

export function urgency(ageingDays: number, slaAtRisk: boolean): number {
  return Math.min(2, 1 + ageingDays / 90) * (slaAtRisk ? SLA_RISK_MULTIPLIER : 1);
}

export function rawPriority(input: PriorityInput): number {
  return (
    input.probability *
    (Math.max(0, input.outstandingCents) / 100) *
    urgency(input.ageingDays, isSlaAtRisk(input.slaStatus))
  );
}

export function priorityLabel(score: number): PriorityLabel {
  if (score >= 90) return "critical";
  if (score >= 70) return "high";
  if (score >= 30) return "medium";
  return "low";
}

// Percentile rank on 0–100: the lowest raw value scores 0, the highest 100,
// equal values share the midpoint of their ranks. A single case scores 100.
export function percentileScores(values: readonly { id: string; raw: number }[]): Map<string, number> {
  const scores = new Map<string, number>();
  const n = values.length;
  if (n === 0) return scores;
  const sorted = [...values].sort((a, b) => a.raw - b.raw);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && sorted[j + 1].raw === sorted[i].raw) j += 1;
    const midRank = (i + j) / 2;
    const score = n === 1 ? 100 : Math.round((100 * midRank) / (n - 1));
    for (let k = i; k <= j; k += 1) scores.set(sorted[k].id, score);
    i = j + 1;
  }
  return scores;
}

export function rankCases(inputs: readonly PriorityInput[]): Map<string, RankedCase> {
  const raws = inputs.map((input) => ({ id: input.id, raw: rawPriority(input) }));
  const scores = percentileScores(raws);
  const ranked = new Map<string, RankedCase>();
  inputs.forEach((input, i) => {
    const slaAtRisk = isSlaAtRisk(input.slaStatus);
    const score = scores.get(input.id)!;
    ranked.set(input.id, {
      raw: raws[i].raw,
      urgency: urgency(input.ageingDays, slaAtRisk),
      slaAtRisk,
      score,
      label: priorityLabel(score),
    });
  });
  return ranked;
}
