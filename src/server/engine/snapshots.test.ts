import { describe, expect, it } from "vitest";
import { buildSnapshots, type SnapshotCase } from "./snapshots";

const NOW = new Date("2026-03-20T12:00:00Z");
const d = (s: string) => new Date(`${s}T00:00:00Z`);

function closed(id: string, agency: string, assigned: string, resolved: string, overdue: number, paid: number): SnapshotCase {
  return {
    id,
    dcaAgencyId: agency,
    status: "closed",
    priority: "medium",
    assignedAt: d(assigned),
    firstContactAt: new Date(d(assigned).getTime() + 10 * 3600_000),
    resolvedAt: d(resolved),
    closedAt: d(resolved),
    statusChangedAt: d(resolved),
    slaExtensionHours: 0,
    overdueCents: overdue,
    paidCents: paid,
  };
}

describe("monthly snapshots", () => {
  const input = {
    cases: [
      closed("c1", "a", "2026-02-01", "2026-03-05", 1000, 1000),
      closed("c2", "a", "2026-02-10", "2026-03-10", 1000, 0),
      closed("c3", "b", "2026-01-01", "2026-03-15", 1000, 900), // resolved after 73 days: breached
      closed("c4", "b", "2026-01-05", "2026-02-20", 1000, 1000),
    ],
    payments: [
      { caseId: "c1", cents: 1000, at: d("2026-03-04") },
      { caseId: "c3", cents: 900, at: d("2026-03-14") },
    ],
    escalations: [{ caseId: "c2", at: d("2026-03-01") }],
    agencies: [
      { id: "a", commissionRate: 10 },
      { id: "b", commissionRate: 20 },
    ],
    policies: new Map(),
  };
  const rows = buildSnapshots(input, NOW, 2);
  const march = (agency: string) => rows.find((r) => r.agencyId === agency && r.periodStart === "2026-03-01")!;

  it("one row per agency and month, oldest first", () => {
    expect(rows.map((r) => `${r.periodStart}/${r.agencyId}`)).toEqual([
      "2026-02-01/a", "2026-02-01/b", "2026-03-01/a", "2026-03-01/b",
    ]);
    expect(march("a").periodEnd).toBe("2026-03-31");
  });

  it("recovery, SLA compliance, commission and escalation per month", () => {
    expect(march("a")).toMatchObject({
      finishedCases: 2, recoveredCases: 1, recoveryRate: 50, slaCompliance: 100,
      totalRecoveredCents: 1000, commissionCostCents: 100, escalationRate: 50, avgResolutionDays: 30, // 32 and 28 days
    });
    expect(march("b")).toMatchObject({ finishedCases: 1, recoveredCases: 1, recoveryRate: 90, slaCompliance: 0, commissionCostCents: 180 });
  });

  it("rank by recovery rate and trend against the month before", () => {
    expect(march("b").rank).toBe(1);
    expect(march("a").rank).toBe(2);
    expect(march("b").trend).toBe("down"); // 100% in February, 90% in March
    expect(march("a").trend).toBeNull(); // nothing finished in February
  });
});
