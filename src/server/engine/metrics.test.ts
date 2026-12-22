import { describe, expect, it } from "vitest";
import { accuracyBands, lastMonths, median, monthRange, trainingCountsAt } from "./metrics";

describe("metrics", () => {
  it("median of odd, even and empty lists", () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });

  it("calendar months in UTC", () => {
    const now = new Date("2026-03-15T10:00:00Z");
    expect(monthRange(now, 0).key).toBe("2026-03");
    expect(monthRange(now, 3).key).toBe("2025-12");
    expect(monthRange(now, 3).end.toISOString()).toBe("2026-01-01T00:00:00.000Z");
    expect(lastMonths(now, 3).map((m) => m.key)).toEqual(["2026-01", "2026-02", "2026-03"]);
  });

  it("training counts: cases finished strictly before each decision", () => {
    expect(trainingCountsAt([30, 10, 20], [5, 10, 11, 25, 99])).toEqual([0, 0, 1, 2, 3]);
    expect(trainingCountsAt([], [1])).toEqual([0]);
  });

  it("accuracy bands: predicted vs actual per band", () => {
    const result = accuracyBands([
      { predicted: 0.1, recovered: false },
      { predicted: 0.15, recovered: true },
      { predicted: 0.9, recovered: true },
      { predicted: 1, recovered: true },
    ]);
    expect(result.cases).toBe(4);
    expect(result.bands[0]).toMatchObject({ cases: 2, recovered: 1, actual: 0.5 });
    expect(result.bands[0].predicted).toBeCloseTo(0.125);
    expect(result.bands[4]).toMatchObject({ cases: 2, actual: 1 });
    expect(result.bands[2]).toMatchObject({ cases: 0, predicted: null, actual: null });
    expect(result.brierScore).toBeCloseTo((0.01 + 0.7225 + 0.01 + 0) / 4);
  });
});
