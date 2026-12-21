// Recovery probability with its explanation (docs/PLAN.md 5.1):
//   p_base   = (recovered_s + α · p_global) / (n_s + α)
//   logit(p) = logit(p_base) + 0.4 · (credit − 650) / 100
//              + 0.5 · promises − 0.3 · failedStreak
// Adjustments are applied in this fixed order; each is explained in
// log-odds and as the change in percentage points it causes.
import { segmentRate, type EngineModel } from "./model";
import { segmentOf, type Segment } from "./segments";

export const WEIGHTS = {
  credit: 0.4,
  promises: 0.5,
  failedStreak: -0.3,
} as const;
export const CREDIT_PIVOT = 650;
export const PROMISE_WINDOW_DAYS = 30;
export const MIN_PROBABILITY = 0.01;
export const MAX_PROBABILITY = 0.99;

const FAILED_OUTCOMES = new Set(["no_answer", "wrong_contact"]);

export type ContactInput = { outcome: string; attemptedAt: Date };

export type ProbabilityInput = {
  // Outstanding amount (overdue − paid) in cents.
  outstandingCents: number;
  ageingDays: number;
  riskLevel: string | null;
  creditScore: number | null;
  // "promise to pay" outcomes in the last 30 days.
  promises: number;
  // Trailing no_answer / wrong_contact attempts.
  failedStreak: number;
};

export type AdjustmentFactor = "credit" | "promises" | "failed_streak";

export type Adjustment = {
  factor: AdjustmentFactor;
  // The input the adjustment uses (credit score, count), or null.
  value: number | null;
  logOdds: number;
  // Change in percentage points caused by this step, given the steps before it.
  points: number;
  text: string;
};

export type ProbabilityExplanation = {
  probability: number;
  base: {
    segment: Segment;
    cases: number;
    recovered: number;
    globalRate: number;
    probability: number;
  };
  adjustments: Adjustment[];
  // True when the result hit the [0.01, 0.99] bounds.
  clamped: boolean;
};

const clamp = (p: number) => Math.min(MAX_PROBABILITY, Math.max(MIN_PROBABILITY, p));
const logit = (p: number) => Math.log(p / (1 - p));
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
const round = (value: number, digits: number) => Number(value.toFixed(digits));

function signedPoints(points: number): string {
  const whole = Math.round(points);
  if (whole === 0) return "0 pts";
  return `${whole > 0 ? "+" : "−"}${Math.abs(whole)} pts`;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

// promise_to_pay outcomes in the PROMISE_WINDOW_DAYS before `now`.
export function countRecentPromises(contacts: readonly ContactInput[], now: Date): number {
  const since = now.getTime() - PROMISE_WINDOW_DAYS * 24 * 60 * 60 * 1000;
  return contacts.filter(
    (c) =>
      c.outcome === "promise_to_pay" &&
      c.attemptedAt.getTime() >= since &&
      c.attemptedAt.getTime() <= now.getTime()
  ).length;
}

// Consecutive no_answer / wrong_contact attempts, counted from the newest.
export function countFailedStreak(contacts: readonly ContactInput[]): number {
  const newestFirst = [...contacts].sort(
    (a, b) => b.attemptedAt.getTime() - a.attemptedAt.getTime()
  );
  let streak = 0;
  for (const c of newestFirst) {
    if (!FAILED_OUTCOMES.has(c.outcome)) break;
    streak += 1;
  }
  return streak;
}

export function predictRecovery(model: EngineModel, input: ProbabilityInput): ProbabilityExplanation {
  const segment = segmentOf({
    amountCents: input.outstandingCents,
    ageingDays: input.ageingDays,
    riskLevel: input.riskLevel,
  });
  const tally = model.segments.get(segment.key) ?? { n: 0, recovered: 0 };
  // Bounded before logit so an all-or-nothing segment stays finite.
  const base = clamp(segmentRate(model, segment.key));

  const steps: { factor: AdjustmentFactor; value: number | null; logOdds: number; text: (pts: string) => string }[] = [
    input.creditScore === null
      ? { factor: "credit", value: null, logOdds: 0, text: (pts) => `No credit score → ${pts}` }
      : {
          factor: "credit",
          value: input.creditScore,
          logOdds: (WEIGHTS.credit * (input.creditScore - CREDIT_PIVOT)) / 100,
          text: (pts) => `Credit score ${input.creditScore} → ${pts}`,
        },
    {
      factor: "promises",
      value: input.promises,
      logOdds: WEIGHTS.promises * input.promises,
      text: (pts) => `${plural(input.promises, "promise")} to pay in the last ${PROMISE_WINDOW_DAYS} days → ${pts}`,
    },
    {
      factor: "failed_streak",
      value: input.failedStreak,
      logOdds: WEIGHTS.failedStreak * input.failedStreak,
      text: (pts) => `${plural(input.failedStreak, "failed contact")} in a row → ${pts}`,
    },
  ];

  let logOdds = logit(base);
  let current = base;
  const adjustments: Adjustment[] = steps.map((step) => {
    logOdds += step.logOdds;
    const next = sigmoid(logOdds);
    const points = (next - current) * 100;
    current = next;
    return {
      factor: step.factor,
      value: step.value,
      logOdds: round(step.logOdds, 4),
      points: round(points, 1),
      text: step.text(signedPoints(points)),
    };
  });

  const probability = clamp(current);
  return {
    probability: round(probability, 4),
    base: {
      segment,
      cases: tally.n,
      recovered: tally.recovered,
      globalRate: round(model.globalRate, 4),
      probability: round(base, 4),
    },
    adjustments,
    clamped: probability !== current,
  };
}
