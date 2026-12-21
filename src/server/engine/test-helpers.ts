// Builders for the engine unit tests (not used by application code).
import type { HistoricalCase } from "./model";

export const NOW = new Date("2026-12-21T12:00:00Z");

export function history(
  overrides: Partial<HistoricalCase> & { recovered?: boolean } = {}
): HistoricalCase {
  const { recovered = true, ...rest } = overrides;
  const overdueCents = rest.overdueCents ?? 10_000_00;
  return {
    status: recovered ? "closed" : "written_off",
    overdueCents,
    // A recovered case is paid in full unless the test says otherwise.
    paidCents: recovered ? overdueCents : 0,
    ageingDays: 10,
    riskLevel: "medium",
    agencyId: "agency-a",
    slaBreached: false,
    finishedAt: new Date("2026-12-01T00:00:00Z"),
    ...rest,
  };
}

export function many(count: number, overrides: Parameters<typeof history>[0] = {}): HistoricalCase[] {
  return Array.from({ length: count }, () => history(overrides));
}
