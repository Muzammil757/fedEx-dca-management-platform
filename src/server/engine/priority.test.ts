import { describe, expect, it } from "vitest";
import {
  percentileScores,
  priorityLabel,
  rankCases,
  rawPriority,
  urgency,
  type PriorityInput,
} from "./priority";

const item = (id: string, overrides: Partial<PriorityInput> = {}): PriorityInput => ({
  id,
  probability: 0.5,
  outstandingCents: 10_000_00,
  ageingDays: 0,
  slaStatus: "on-track",
  ...overrides,
});

describe("urgency", () => {
  it("grows with ageing up to 2, times 1.5 when the SLA is at risk", () => {
    expect(urgency(0, false)).toBe(1);
    expect(urgency(45, false)).toBeCloseTo(1.5);
    expect(urgency(90, false)).toBe(2);
    expect(urgency(400, false)).toBe(2);
    expect(urgency(400, true)).toBe(3);
  });
});

describe("priority ordering", () => {
  it("ranks by p × outstanding × urgency", () => {
    const ranked = rankCases([
      item("small", { outstandingCents: 1_000_00 }),
      item("likely", { probability: 0.9 }),
      item("unlikely", { probability: 0.1 }),
      item("breached", { slaStatus: "breached" }),
      item("old", { ageingDays: 90 }),
    ]);
    const order = [...ranked.entries()].sort((a, b) => b[1].raw - a[1].raw).map(([id]) => id);
    expect(order).toEqual(["old", "likely", "breached", "unlikely", "small"]);
    expect(ranked.get("old")!.score).toBe(100);
    expect(ranked.get("small")!.score).toBe(0);
  });

  it("raises priority when the SLA is at risk or breached", () => {
    const base = rawPriority(item("a"));
    expect(rawPriority(item("a", { slaStatus: "at-risk" }))).toBeCloseTo(base * 1.5);
    expect(rawPriority(item("a", { slaStatus: "breached" }))).toBeCloseTo(base * 1.5);
  });

  it("gives equal raw values the same score", () => {
    const scores = percentileScores([
      { id: "a", raw: 1 }, { id: "b", raw: 2 }, { id: "c", raw: 2 }, { id: "d", raw: 3 },
    ]);
    expect(scores.get("b")).toBe(scores.get("c"));
    expect(scores.get("a")).toBe(0);
    expect(scores.get("d")).toBe(100);
  });

  it("scores a single case 100 and an empty list as empty", () => {
    expect(percentileScores([{ id: "only", raw: 5 }]).get("only")).toBe(100);
    expect(percentileScores([]).size).toBe(0);
  });

  it("spreads scores over 0–100", () => {
    const inputs = Array.from({ length: 101 }, (_, i) => item(`c${i}`, { outstandingCents: (i + 1) * 100 }));
    const ranked = rankCases(inputs);
    expect(ranked.get("c0")!.score).toBe(0);
    expect(ranked.get("c50")!.score).toBe(50);
    expect(ranked.get("c100")!.score).toBe(100);
  });
});

describe("priority label", () => {
  it("comes from the score: ≥ 90 critical, ≥ 70 high, ≥ 30 medium, else low", () => {
    expect([100, 90, 89, 70, 69, 30, 29, 0].map(priorityLabel)).toEqual([
      "critical", "critical", "high", "high", "medium", "medium", "low", "low",
    ]);
  });
});
