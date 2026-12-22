import { describe, expect, it } from "vitest";
import {
  ALPHA,
  agencySegmentRate,
  agencySlaRate,
  buildModel,
  isRecovered,
  NEUTRAL_RATE,
  segmentRate,
  smooth,
} from "./model";
import { ageingBand, amountBand, daysBetween, segmentOf } from "./segments";
import { history, many, NOW } from "./test-helpers";

const SMALL_SEGMENT = segmentOf({ amountCents: 10_000_00, ageingDays: 10, riskLevel: "medium" }).key;
const LARGE_SEGMENT = segmentOf({ amountCents: 5_00_000_00, ageingDays: 200, riskLevel: "high" }).key;

describe("segments", () => {
  it("puts amounts and ageing into the plan's bands", () => {
    expect(amountBand(24_999_99)).toBe("under_25k");
    expect(amountBand(25_000_00)).toBe("25k_to_1l");
    expect(amountBand(1_00_000_00)).toBe("25k_to_1l");
    expect(amountBand(1_00_000_01)).toBe("over_1l");
    expect([0, 30, 31, 90, 91, 180, 181].map(ageingBand)).toEqual([
      "0_30", "0_30", "31_90", "31_90", "91_180", "91_180", "over_180",
    ]);
  });

  it("treats a missing risk level as its own segment", () => {
    expect(segmentOf({ amountCents: 1, ageingDays: 0, riskLevel: null }).risk).toBe("unknown");
    expect(segmentOf({ amountCents: 1, ageingDays: 0, riskLevel: "bogus" }).risk).toBe("unknown");
  });

  it("counts whole days from a due date and never goes negative", () => {
    expect(daysBetween("2026-12-01", NOW)).toBe(20);
    expect(daysBetween("2027-01-01", NOW)).toBe(0);
  });
});

describe("recovered definition", () => {
  it("needs a closed case with at least 80% paid", () => {
    expect(isRecovered({ status: "closed", overdueCents: 1000, paidCents: 800 })).toBe(true);
    expect(isRecovered({ status: "closed", overdueCents: 1000, paidCents: 799 })).toBe(false);
    expect(isRecovered({ status: "written_off", overdueCents: 1000, paidCents: 1000 })).toBe(false);
  });
});

describe("smoothing", () => {
  it("is (successes + α·prior) / (n + α) with α = 10", () => {
    expect(ALPHA).toBe(10);
    expect(smooth(3, 4, 0.5)).toBeCloseTo((3 + 5) / 14);
  });

  it("keeps a small segment near the global rate", () => {
    // 90 recovered of 100 overall; the small segment has 1 case, not recovered.
    const model = buildModel(
      [...many(90), ...many(9, { recovered: false }), history({ recovered: false, overdueCents: 5_00_000_00, ageingDays: 200, riskLevel: "high" })],
      NOW
    );
    expect(model.globalRate).toBeCloseTo(0.9);
    const small = segmentRate(model, LARGE_SEGMENT);
    // Raw rate would be 0; smoothed it stays close to 0.9.
    expect(small).toBeCloseTo((0 + 10 * 0.9) / (1 + 10));
    expect(small).toBeGreaterThan(0.8);
  });

  it("lets a large segment move away from the global rate", () => {
    const model = buildModel(
      [...many(200, { recovered: false }), ...many(100, { overdueCents: 5_00_000_00, ageingDays: 200, riskLevel: "high" })],
      NOW
    );
    // (100 + 10 · 1/3) / 110 ≈ 0.94; the global rate is 1/3.
    expect(segmentRate(model, LARGE_SEGMENT)).toBeGreaterThan(0.9);
    expect(segmentRate(model, SMALL_SEGMENT)).toBeLessThan(0.05);
  });

  it("uses a neutral rate when there is no history at all", () => {
    const model = buildModel([], NOW);
    expect(model.globalRate).toBe(NEUTRAL_RATE);
    expect(segmentRate(model, SMALL_SEGMENT)).toBe(NEUTRAL_RATE);
    expect(agencySegmentRate(model, "new", SMALL_SEGMENT)).toBe(NEUTRAL_RATE);
  });

  it("smooths an agency's rate toward the segment rate", () => {
    const model = buildModel(
      [...many(50, { agencyId: "a" }), ...many(50, { agencyId: "b", recovered: false }), history({ agencyId: "c" })],
      NOW
    );
    const segment = segmentRate(model, SMALL_SEGMENT);
    expect(agencySegmentRate(model, "a", SMALL_SEGMENT)).toBeGreaterThan(segment);
    expect(agencySegmentRate(model, "b", SMALL_SEGMENT)).toBeLessThan(segment);
    // One case moves a new agency only a little.
    expect(Math.abs(agencySegmentRate(model, "c", SMALL_SEGMENT) - segment)).toBeLessThan(0.05);
    expect(agencySegmentRate(model, "unknown", SMALL_SEGMENT)).toBeCloseTo(segment);
  });
});

describe("SLA(a)", () => {
  it("counts only cases finished in the last 90 days, smoothed toward the overall share", () => {
    const old = new Date("2026-08-01T00:00:00Z");
    const model = buildModel(
      [
        ...many(10, { agencyId: "a", slaBreached: true }),
        ...many(10, { agencyId: "b" }),
        ...many(30, { agencyId: "a", finishedAt: old }),
      ],
      NOW
    );
    expect(model.sla.global).toEqual({ n: 20, met: 10 });
    expect(agencySlaRate(model, "a")).toBeCloseTo((0 + 10 * 0.5) / 20);
    expect(agencySlaRate(model, "b")).toBeCloseTo((10 + 10 * 0.5) / 20);
    expect(agencySlaRate(model, "new")).toBeCloseTo(0.5);
  });
});
