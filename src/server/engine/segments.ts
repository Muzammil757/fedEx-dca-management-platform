// Case segments for the recovery model (docs/PLAN.md 5.1): amount band x
// ageing band x customer risk level. Pure: no database, no clock.

export const DAY_MS = 24 * 60 * 60 * 1000;

export type AmountBand = "under_25k" | "25k_to_1l" | "over_1l";
export type AgeingBand = "0_30" | "31_90" | "91_180" | "over_180";
export type RiskLevel = "low" | "medium" | "high" | "critical" | "unknown";

const AMOUNT_LABELS: Record<AmountBand, string> = {
  under_25k: "under 25k",
  "25k_to_1l": "25k–1L",
  over_1l: "over 1L",
};

const AGEING_LABELS: Record<AgeingBand, string> = {
  "0_30": "0–30 days",
  "31_90": "31–90 days",
  "91_180": "91–180 days",
  over_180: "180+ days",
};

// Amounts are whole cents (see src/server/money.ts).
export function amountBand(cents: number): AmountBand {
  if (cents < 25_000_00) return "under_25k";
  if (cents <= 1_00_000_00) return "25k_to_1l";
  return "over_1l";
}

export function ageingBand(days: number): AgeingBand {
  if (days <= 30) return "0_30";
  if (days <= 90) return "31_90";
  if (days <= 180) return "91_180";
  return "over_180";
}

export function riskOf(value: string | null | undefined): RiskLevel {
  return value === "low" || value === "medium" || value === "high" || value === "critical"
    ? value
    : "unknown";
}

// Whole days from the due date to `at`, never negative. A "YYYY-MM-DD"
// date is read as midnight UTC.
export function daysBetween(from: Date | string, at: Date): number {
  const start = typeof from === "string" ? new Date(`${from}T00:00:00Z`) : from;
  return Math.max(0, Math.floor((at.getTime() - start.getTime()) / DAY_MS));
}

export type Segment = {
  key: string;
  amountBand: AmountBand;
  ageingBand: AgeingBand;
  risk: RiskLevel;
  label: string;
};

export function segmentOf(input: {
  amountCents: number;
  ageingDays: number;
  riskLevel: string | null | undefined;
}): Segment {
  const amount = amountBand(input.amountCents);
  const ageing = ageingBand(input.ageingDays);
  const risk = riskOf(input.riskLevel);
  return {
    key: `${amount}|${ageing}|${risk}`,
    amountBand: amount,
    ageingBand: ageing,
    risk,
    label: `${AMOUNT_LABELS[amount]}, ${AGEING_LABELS[ageing]}, ${risk === "unknown" ? "unknown" : risk} risk`,
  };
}
