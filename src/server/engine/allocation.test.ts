import { describe, expect, it } from "vitest";
import {
  allocateBatch,
  allocateOne,
  FIT_WEIGHTS,
  scoreAgencies,
  type AgencyInput,
  type AllocationCase,
} from "./allocation";
import { buildModel } from "./model";
import { segmentOf } from "./segments";
import { many, NOW } from "./test-helpers";

const SEGMENT = segmentOf({ amountCents: 10_000_00, ageingDays: 10, riskLevel: "medium" }).key;

// Agency "good" recovers 90% of 50 cases, "poor" 20% of 50.
const model = buildModel(
  [
    ...many(45, { agencyId: "good" }),
    ...many(5, { agencyId: "good", recovered: false }),
    ...many(10, { agencyId: "poor" }),
    ...many(40, { agencyId: "poor", recovered: false }),
  ],
  NOW
);

const agency = (id: string, overrides: Partial<AgencyInput> = {}): AgencyInput => ({
  id,
  name: id,
  status: "active",
  maxActiveCases: 10,
  load: 0,
  specializations: ["consumer", "commercial"],
  ...overrides,
});

const kase = (id: string, overrides: Partial<AllocationCase> = {}): AllocationCase => ({
  id,
  caseNumber: id,
  priorityScore: 50,
  segmentKey: SEGMENT,
  customerSegment: "consumer",
  ...overrides,
});

describe("fit score", () => {
  it("is 0.45·R + 0.25·SLA + 0.15·spec + 0.15·(1 − load/capacity)", () => {
    const [score] = scoreAgencies(model, kase("c"), [agency("good", { load: 4 })]);
    const expected =
      FIT_WEIGHTS.recovery * score.recoveryRate +
      FIT_WEIGHTS.sla * score.slaCompliance +
      FIT_WEIGHTS.specialization * 1 +
      FIT_WEIGHTS.capacity * 0.6;
    expect(score.capacityHeadroom).toBeCloseTo(0.6);
    expect(score.fit).toBeCloseTo(expected, 3);
  });

  it("prefers the agency with the better recovery rate in the segment", () => {
    const result = allocateOne(model, kase("c"), [agency("poor"), agency("good")]);
    expect(result.chosenAgencyId).toBe("good");
    expect(result.scores.map((s) => s.agencyId)).toEqual(["good", "poor"]);
  });

  it("counts a specialization match", () => {
    const scores = scoreAgencies(model, kase("c", { customerSegment: "commercial" }), [
      agency("x", { specializations: ["consumer"] }),
      agency("y", { specializations: ["commercial"] }),
    ]);
    expect(scores[0].agencyId).toBe("y");
    expect(scores.find((s) => s.agencyId === "x")!.specializationMatch).toBe(0);
  });
});

describe("eligibility", () => {
  it("skips paused, flagged and terminated agencies", () => {
    for (const status of ["paused", "flagged", "terminated"]) {
      const result = allocateOne(model, kase("c"), [agency("good", { status }), agency("poor")]);
      expect(result.chosenAgencyId).toBe("poor");
      const skipped = result.scores.find((s) => s.agencyId === "good")!;
      expect(skipped).toMatchObject({ eligible: false, ineligibleReason: "not_active" });
    }
  });

  it("skips an agency at its case cap", () => {
    const result = allocateOne(model, kase("c"), [agency("good", { load: 10 }), agency("poor")]);
    expect(result.chosenAgencyId).toBe("poor");
    expect(result.scores.find((s) => s.agencyId === "good")!.ineligibleReason).toBe("at_capacity");
  });

  it("leaves the case unassigned with a reason when nothing is eligible", () => {
    const result = allocateOne(model, kase("c"), [agency("good", { status: "paused" }), agency("poor", { load: 10 })]);
    expect(result.chosenAgencyId).toBeNull();
    expect(result.reason).toBe("No eligible agency: 1 not active, 1 at their case cap");
    expect(result.scores).toHaveLength(2);
    expect(allocateOne(model, kase("c"), []).reason).toBe("No DCA agency exists");
  });
});

describe("ties", () => {
  it("go to the lower load, then the lower agency id", () => {
    // Equal capacity headroom (0/10 vs 0/20) and no history: equal fit.
    const empty = buildModel([], NOW);
    const byLoad = allocateOne(empty, kase("c"), [agency("b", { maxActiveCases: 20, load: 2 }), agency("a", { load: 1 })]);
    expect(byLoad.chosenAgencyId).toBe("a");
    const byId = allocateOne(empty, kase("c"), [agency("b"), agency("a")]);
    expect(byId.chosenAgencyId).toBe("a");
  });
});

describe("batch allocation", () => {
  it("respects case caps as load grows", () => {
    const cases = Array.from({ length: 7 }, (_, i) => kase(`c${i}`));
    const results = allocateBatch(model, cases, [agency("good", { maxActiveCases: 3 }), agency("poor", { maxActiveCases: 3 })]);
    const count = (id: string) => results.filter((r) => r.chosenAgencyId === id).length;
    expect(count("good")).toBe(3);
    expect(count("poor")).toBe(3);
    expect(results.filter((r) => r.chosenAgencyId === null)).toHaveLength(1);
    expect(results.at(-1)!.reason).toContain("at their case cap");
  });

  it("handles the highest priority first, then the case number", () => {
    const cases = [
      kase("low", { caseNumber: "C-1", priorityScore: 10 }),
      kase("none", { caseNumber: "C-0", priorityScore: null }),
      kase("high-b", { caseNumber: "C-3", priorityScore: 90 }),
      kase("high-a", { caseNumber: "C-2", priorityScore: 90 }),
    ];
    const results = allocateBatch(model, cases, [agency("good", { maxActiveCases: 1 }), agency("poor", { maxActiveCases: 10 })]);
    expect(results.map((r) => r.caseId)).toEqual(["high-a", "high-b", "low", "none"]);
    // The best agency goes to the highest-priority case.
    expect(results[0].chosenAgencyId).toBe("good");
    expect(results.slice(1).every((r) => r.chosenAgencyId === "poor")).toBe(true);
  });

  it("is deterministic and does not modify its inputs", () => {
    const agencies = [agency("good", { maxActiveCases: 4 }), agency("poor", { maxActiveCases: 4 }), agency("mid", { maxActiveCases: 4 })];
    const cases = Array.from({ length: 10 }, (_, i) => kase(`c${i}`, { caseNumber: `C-${i}`, priorityScore: (i * 37) % 100 }));
    const snapshot = JSON.stringify({ agencies, cases });
    const first = allocateBatch(model, cases, agencies);
    const second = allocateBatch(model, [...cases].reverse(), [...agencies].reverse());
    expect(second).toEqual(first);
    expect(JSON.stringify({ agencies, cases })).toBe(snapshot);
  });

  it("records the load each case saw in its score table", () => {
    const results = allocateBatch(model, [kase("a", { priorityScore: 2 }), kase("b", { priorityScore: 1 })], [agency("good")]);
    expect(results[0].scores[0].load).toBe(0);
    expect(results[1].scores[0].load).toBe(1);
  });
});
