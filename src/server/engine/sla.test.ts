import { describe, expect, it } from "vitest";
import {
  AGENCY_COMPLIANCE_MIN_CASES,
  DEFAULT_SLA_POLICIES,
  HOUR_MS,
  agencyCompliance30d,
  complianceBetween,
  computeSla,
  slaOutcomeBetween,
  type SlaCaseInput,
  type SlaPriority,
} from "./sla";
import { DAY_MS } from "./segments";
import { NOW } from "./test-helpers";

const hoursAgo = (h: number) => new Date(NOW.getTime() - h * HOUR_MS);
const medium = DEFAULT_SLA_POLICIES.medium; // 72 h first contact, 60 days resolve
const policies = new Map<SlaPriority, typeof medium>();

function slaCase(overrides: Partial<SlaCaseInput> = {}): SlaCaseInput {
  return {
    status: "allocated",
    priority: "medium",
    assignedAt: hoursAgo(10),
    firstContactAt: null,
    resolvedAt: null,
    closedAt: null,
    statusChangedAt: null,
    slaExtensionHours: 0,
    ...overrides,
  };
}

describe("computeSla", () => {
  it("has no clock before allocation", () => {
    const r = computeSla(slaCase({ status: "unassigned", assignedAt: null }), medium, NOW);
    expect(r.status).toBe("not-started");
    expect(r.hoursRemaining).toBeNull();
  });

  it("is on track early in the window and counts down to first contact", () => {
    const r = computeSla(slaCase(), medium, NOW);
    expect(r.status).toBe("on-track");
    expect(r.firstContact?.state).toBe("on_track");
    expect(r.hoursRemaining).toBe(62);
  });

  it("is at risk at 80% of the first-contact window", () => {
    expect(computeSla(slaCase({ assignedAt: hoursAgo(57) }), medium, NOW).status).toBe("on-track");
    expect(computeSla(slaCase({ assignedAt: hoursAgo(58) }), medium, NOW).status).toBe("at-risk");
  });

  it("breaches when first contact is late and stays breached after a late contact", () => {
    const late = computeSla(slaCase({ assignedAt: hoursAgo(80) }), medium, NOW);
    expect(late.status).toBe("breached");
    expect(late.hoursRemaining).toBeLessThan(0);
    expect(late.breachedAt?.getTime()).toBe(hoursAgo(8).getTime());
    const contactedLate = computeSla(slaCase({ assignedAt: hoursAgo(80), firstContactAt: hoursAgo(2) }), medium, NOW);
    expect(contactedLate.firstContact?.state).toBe("missed");
    expect(contactedLate.status).toBe("breached");
  });

  it("after a timely first contact, the resolve window is the next deadline", () => {
    const r = computeSla(slaCase({ assignedAt: hoursAgo(100), firstContactAt: hoursAgo(90) }), medium, NOW);
    expect(r.status).toBe("on-track");
    expect(r.firstContact?.state).toBe("met");
    expect(r.nextDueAt?.getTime()).toBe(hoursAgo(100).getTime() + 60 * DAY_MS);
  });

  it("an extension adds hours to the resolve window", () => {
    const base = { assignedAt: hoursAgo(61 * 24), firstContactAt: hoursAgo(60 * 24), status: "negotiating" };
    expect(computeSla(slaCase(base), medium, NOW).status).toBe("breached");
    expect(computeSla(slaCase({ ...base, slaExtensionHours: 48 }), medium, NOW).status).toBe("at-risk");
  });

  it("final cases are met or breached, never at risk", () => {
    const ok = slaCase({ status: "closed", assignedAt: hoursAgo(20 * 24), firstContactAt: hoursAgo(19 * 24), resolvedAt: hoursAgo(5 * 24), closedAt: hoursAgo(4 * 24) });
    expect(computeSla(ok, medium, NOW).status).toBe("met");
    expect(computeSla(ok, medium, NOW).hoursRemaining).toBeNull();
    const slow = { ...ok, assignedAt: hoursAgo(70 * 24), firstContactAt: hoursAgo(69 * 24) };
    expect(computeSla(slow, medium, NOW).status).toBe("breached");
    const neverContacted = { ...ok, firstContactAt: null };
    expect(computeSla(neverContacted, medium, NOW).firstContact?.state).toBe("missed");
  });

  it("judges a written-off case by its write-off date", () => {
    const base = { status: "written_off", assignedAt: hoursAgo(90 * 24), firstContactAt: hoursAgo(89 * 24) };
    expect(computeSla(slaCase({ ...base, statusChangedAt: hoursAgo(40 * 24) }), medium, NOW).status).toBe("met");
    expect(computeSla(slaCase({ ...base, statusChangedAt: hoursAgo(10 * 24) }), medium, NOW).status).toBe("breached");
  });

  it("uses the policy's own windows", () => {
    const c = slaCase({ priority: "critical", assignedAt: hoursAgo(30) });
    expect(computeSla(c, DEFAULT_SLA_POLICIES.critical, NOW).status).toBe("breached");
    expect(computeSla(c, DEFAULT_SLA_POLICIES.low, NOW).status).toBe("on-track");
  });
});

describe("compliance", () => {
  const from = new Date(NOW.getTime() - 30 * DAY_MS);
  const finished = (daysAgo: number, onTime: boolean): SlaCaseInput =>
    slaCase({
      status: "closed",
      assignedAt: hoursAgo((daysAgo + (onTime ? 20 : 70)) * 24),
      firstContactAt: hoursAgo((daysAgo + (onTime ? 19 : 69)) * 24),
      resolvedAt: hoursAgo(daysAgo * 24),
      closedAt: hoursAgo(daysAgo * 24),
    });

  it("counts final cases by the day they finished and open cases once breached", () => {
    expect(slaOutcomeBetween(finished(5, true), medium, from, NOW)).toBe("met");
    expect(slaOutcomeBetween(finished(5, false), medium, from, NOW)).toBe("breached");
    expect(slaOutcomeBetween(finished(40, true), medium, from, NOW)).toBeNull();
    expect(slaOutcomeBetween(slaCase(), medium, from, NOW)).toBeNull();
    expect(slaOutcomeBetween(slaCase({ assignedAt: hoursAgo(100) }), medium, from, NOW)).toBe("breached");
    expect(slaOutcomeBetween(slaCase({ assignedAt: hoursAgo(40 * 24) }), medium, from, NOW)).toBeNull();
  });

  it("rate = met ÷ due", () => {
    const t = complianceBetween([finished(1, true), finished(2, true), finished(3, false), slaCase()], policies, from, NOW);
    expect(t).toEqual({ met: 2, breached: 1, total: 3, rate: 2 / 3 });
  });

  it("agency compliance needs the minimum number of finished cases", () => {
    const few = Array.from({ length: AGENCY_COMPLIANCE_MIN_CASES - 1 }, (_, i) => finished(i + 1, i % 2 === 0));
    expect(agencyCompliance30d(few, policies, NOW).percent).toBeNull();
    const enough = [...few, finished(20, false)];
    const result = agencyCompliance30d(enough, policies, NOW);
    expect(result.finished).toBe(AGENCY_COMPLIANCE_MIN_CASES);
    expect(result.percent).toBe(50);
  });
});
