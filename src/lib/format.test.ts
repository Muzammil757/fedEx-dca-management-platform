import { describe, expect, it } from "vitest";
import { formatInr, formatInrExact, formatPercent, formatShare } from "./format";

describe("formatInr", () => {
  it("shows small amounts in whole rupees", () => {
    expect(formatInr(0)).toBe("₹0");
    expect(formatInr(950)).toBe("₹950");
    expect(formatInr(999.4)).toBe("₹999");
  });

  it("uses K, L and Cr with one decimal", () => {
    expect(formatInr(999.6)).toBe("₹1.0K");
    expect(formatInr(12_500)).toBe("₹12.5K");
    expect(formatInr(400_000)).toBe("₹4.0L");
    expect(formatInr(7_672_559.4)).toBe("₹76.7L");
    expect(formatInr(26_100_000)).toBe("₹2.6Cr");
    expect(formatInr(2_500_000_000)).toBe("₹250.0Cr");
  });

  it("moves to the next unit when rounding reaches it", () => {
    expect(formatInr(99_990)).toBe("₹1.0L");
    expect(formatInr(99_940)).toBe("₹99.9K");
    expect(formatInr(9_999_999)).toBe("₹1.0Cr");
  });

  it("keeps the sign and shows missing values as a dash", () => {
    expect(formatInr(-400_000)).toBe("-₹4.0L");
    expect(formatInr(null)).toBe("–");
    expect(formatInr(undefined)).toBe("–");
    expect(formatInr(Number.NaN)).toBe("–");
  });
});

describe("formatPercent", () => {
  it("rounds to one decimal", () => {
    expect(formatPercent(71.07438016528926)).toBe("71.1%");
    expect(formatPercent(80)).toBe("80.0%");
    expect(formatPercent(0.04)).toBe("0.0%");
    expect(formatPercent(99.96)).toBe("100.0%");
  });

  it("shows missing values as a dash", () => {
    expect(formatPercent(null)).toBe("–");
    expect(formatPercent(Number.POSITIVE_INFINITY)).toBe("–");
  });
});

describe("formatShare", () => {
  it("formats a 0–1 share as a percentage", () => {
    expect(formatShare(0.7107)).toBe("71.1%");
    expect(formatShare(null)).toBe("–");
  });
});

describe("formatInrExact", () => {
  it("shows exact rupees with Indian grouping", () => {
    expect(formatInrExact(123456.5)).toBe("₹1,23,456.50");
    expect(formatInrExact(0)).toBe("₹0");
    expect(formatInrExact(240000)).toBe("₹2,40,000");
  });
});
