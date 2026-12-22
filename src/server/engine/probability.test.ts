import { describe, expect, it } from "vitest";
import { buildModel } from "./model";
import {
  countFailedStreak,
  countRecentPromises,
  MAX_PROBABILITY,
  MIN_PROBABILITY,
  predictRecovery,
  type ProbabilityInput,
} from "./probability";
import { history, many, NOW } from "./test-helpers";

// 60% recovered overall, all in one segment.
const model = buildModel([...many(60), ...many(40, { recovered: false })], NOW);

const input = (overrides: Partial<ProbabilityInput> = {}): ProbabilityInput => ({
  outstandingCents: 10_000_00,
  ageingDays: 10,
  riskLevel: "medium",
  creditScore: null,
  promises: 0,
  failedStreak: 0,
  ...overrides,
});

const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);

describe("predictRecovery", () => {
  it("starts from the smoothed segment rate", () => {
    const result = predictRecovery(model, input());
    expect(result.base.cases).toBe(100);
    expect(result.base.recovered).toBe(60);
    expect(result.probability).toBeCloseTo(0.6, 4);
    expect(result.adjustments.map((a) => a.factor)).toEqual(["credit", "promises", "failed_streak"]);
    expect(result.adjustments.every((a) => a.logOdds === 0 && a.points === 0)).toBe(true);
    expect(result.adjustments[0].text).toBe("No credit score → 0 pts");
  });

  it("applies the plan's log-odds weights", () => {
    const result = predictRecovery(model, input({ creditScore: 750, promises: 2, failedStreak: 1 }));
    const [credit, promises, failed] = result.adjustments;
    expect(credit.logOdds).toBeCloseTo(0.4);
    expect(promises.logOdds).toBeCloseTo(1.0);
    expect(failed.logOdds).toBeCloseTo(-0.3);
    const logOdds = Math.log(0.6 / 0.4) + 0.4 + 1.0 - 0.3;
    expect(result.probability).toBeCloseTo(1 / (1 + Math.exp(-logOdds)), 4);
  });

  it("explains each step in percentage points that add up to the result", () => {
    const result = predictRecovery(model, input({ creditScore: 720, promises: 1, failedStreak: 2 }));
    const total = result.base.probability * 100 + result.adjustments.reduce((sum, a) => sum + a.points, 0);
    expect(total).toBeCloseTo(result.probability * 100, 0);
    expect(result.adjustments[0].text).toMatch(/^Credit score 720 → \+\d+ pts$/);
    expect(result.adjustments[2].text).toMatch(/^2 failed contacts in a row → −\d+ pts$/);
  });

  it("moves the probability in the expected direction", () => {
    const base = predictRecovery(model, input()).probability;
    expect(predictRecovery(model, input({ creditScore: 800 })).probability).toBeGreaterThan(base);
    expect(predictRecovery(model, input({ creditScore: 500 })).probability).toBeLessThan(base);
    expect(predictRecovery(model, input({ promises: 1 })).probability).toBeGreaterThan(base);
    expect(predictRecovery(model, input({ failedStreak: 3 })).probability).toBeLessThan(base);
  });

  it("stays within [0.01, 0.99]", () => {
    const high = predictRecovery(model, input({ creditScore: 900, promises: 50 }));
    const low = predictRecovery(model, input({ creditScore: 300, failedStreak: 50 }));
    expect(high.probability).toBe(MAX_PROBABILITY);
    expect(high.clamped).toBe(true);
    expect(low.probability).toBe(MIN_PROBABILITY);
    expect(low.clamped).toBe(true);
    expect(predictRecovery(model, input()).clamped).toBe(false);
  });

  it("stays finite when a segment is all recovered or all lost", () => {
    const allLost = buildModel(many(500, { recovered: false }), NOW);
    const allWon = buildModel(many(500), NOW);
    for (const m of [allLost, allWon]) {
      const p = predictRecovery(m, input({ creditScore: 700 })).probability;
      expect(Number.isFinite(p)).toBe(true);
      expect(p).toBeGreaterThanOrEqual(MIN_PROBABILITY);
      expect(p).toBeLessThanOrEqual(MAX_PROBABILITY);
    }
  });

  it("falls back to the global rate for an unseen segment", () => {
    const result = predictRecovery(model, input({ outstandingCents: 9_00_000_00, ageingDays: 400, riskLevel: "critical" }));
    expect(result.base.cases).toBe(0);
    expect(result.probability).toBeCloseTo(0.6, 4);
  });

  it("is deterministic", () => {
    const a = predictRecovery(model, input({ creditScore: 610, promises: 1 }));
    const b = predictRecovery(buildModel([...many(60), ...many(40, { recovered: false })], NOW), input({ creditScore: 610, promises: 1 }));
    expect(a).toEqual(b);
  });

  it("ignores history order", () => {
    const rows = [...many(3), history({ recovered: false }), ...many(2)];
    const a = predictRecovery(buildModel(rows, NOW), input());
    const b = predictRecovery(buildModel([...rows].reverse(), NOW), input());
    expect(a).toEqual(b);
  });
});

describe("contact features", () => {
  it("counts promises to pay in the last 30 days only", () => {
    const contacts = [
      { outcome: "promise_to_pay", attemptedAt: daysAgo(1) },
      { outcome: "promise_to_pay", attemptedAt: daysAgo(29) },
      { outcome: "promise_to_pay", attemptedAt: daysAgo(31) },
      { outcome: "reached", attemptedAt: daysAgo(2) },
    ];
    expect(countRecentPromises(contacts, NOW)).toBe(2);
  });

  it("counts trailing no_answer and wrong_contact attempts, newest first", () => {
    const contacts = [
      { outcome: "no_answer", attemptedAt: daysAgo(1) },
      { outcome: "reached", attemptedAt: daysAgo(5) },
      { outcome: "wrong_contact", attemptedAt: daysAgo(2) },
      { outcome: "no_answer", attemptedAt: daysAgo(9) },
    ];
    expect(countFailedStreak(contacts)).toBe(2);
    expect(countFailedStreak([])).toBe(0);
    expect(countFailedStreak([{ outcome: "refused", attemptedAt: daysAgo(1) }])).toBe(0);
  });
});
