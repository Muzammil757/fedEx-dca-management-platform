// KPI helpers (docs/PLAN.md section 8) and the prediction accuracy bands
// (section 2, stand-out 4). Pure: plain data in, numbers out.

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export const mean = (values: readonly number[]): number | null =>
  values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;

// Calendar months in UTC: [start, end) of the month `offset` months before
// the month of `now` (0 = this month).
export function monthRange(now: Date, offset: number): { start: Date; end: Date; key: string } {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offset, 1));
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
  return { start, end, key: start.toISOString().slice(0, 7) };
}

// The last `count` months, oldest first, including the current one.
export function lastMonths(now: Date, count: number) {
  return Array.from({ length: count }, (_, i) => monthRange(now, count - 1 - i));
}

export const inRange = (d: Date | null | undefined, start: Date, end: Date) =>
  !!d && d.getTime() >= start.getTime() && d.getTime() < end.getTime();

// ============================================
// Prediction accuracy: for final cases, the probability predicted at
// allocation against the actual outcome, by 20-point band.
// ============================================
export const PROBABILITY_BANDS = [
  { label: "0–20%", min: 0, max: 0.2 },
  { label: "20–40%", min: 0.2, max: 0.4 },
  { label: "40–60%", min: 0.4, max: 0.6 },
  { label: "60–80%", min: 0.6, max: 0.8 },
  { label: "80–100%", min: 0.8, max: 1.0001 },
] as const;

export type AccuracyInput = { predicted: number; recovered: boolean };

// A prediction counts on the accuracy panel only if the model behind it
// had at least this many final cases to learn from (docs/PLAN.md section 6,
// "Prediction accuracy"); earlier ones are cold-start guesses.
export const ACCURACY_MIN_TRAINING_CASES = 20;

// How many cases had finished before each decision: `finishedAt` are the
// final cases' finish times (ms), `decidedAt` the predictions' times.
export function trainingCountsAt(finishedAt: readonly number[], decidedAt: readonly number[]): number[] {
  const sorted = [...finishedAt].sort((a, b) => a - b);
  return decidedAt.map((t) => {
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid]! < t) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  });
}

export type AccuracyBand = {
  label: string;
  cases: number;
  recovered: number;
  // Mean predicted probability and actual recovery rate (0..1), null if empty.
  predicted: number | null;
  actual: number | null;
};

export function accuracyBands(rows: readonly AccuracyInput[]): {
  bands: AccuracyBand[];
  cases: number;
  // Mean squared error of the predictions (lower is better), null if empty.
  brierScore: number | null;
} {
  const bands = PROBABILITY_BANDS.map((band) => {
    const inBand = rows.filter((r) => r.predicted >= band.min && r.predicted < band.max);
    const recovered = inBand.filter((r) => r.recovered).length;
    return {
      label: band.label,
      cases: inBand.length,
      recovered,
      predicted: mean(inBand.map((r) => r.predicted)),
      actual: inBand.length ? recovered / inBand.length : null,
    };
  });
  const brier = mean(rows.map((r) => (r.predicted - (r.recovered ? 1 : 0)) ** 2));
  return { bands, cases: rows.length, brierScore: brier };
}
