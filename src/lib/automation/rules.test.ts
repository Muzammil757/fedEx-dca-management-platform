import { describe, expect, it } from "vitest";
import { conditionHolds, describeCondition, ruleMatches, type Condition } from "./rules";

// The four seeded rules (migration 0004).
const noContact72h: Condition[] = [
  { field: "hours_since_contact", op: "gte", value: 72 },
  { field: "priority", op: "in", value: ["critical", "high"] },
];
const missedInstalment: Condition[] = [
  { field: "status", op: "eq", value: "payment_plan" },
  { field: "days_since_payment", op: "gte", value: 30 },
];

describe("automation rules", () => {
  it("rule 1 fires on a high case without contact for 72 hours", () => {
    expect(ruleMatches(noContact72h, { hours_since_contact: 80, priority: "high" })).toBe(true);
    expect(ruleMatches(noContact72h, { hours_since_contact: 80, priority: "medium" })).toBe(false);
    expect(ruleMatches(noContact72h, { hours_since_contact: 71, priority: "critical" })).toBe(false);
  });

  it("a missing fact makes the condition false", () => {
    expect(ruleMatches(noContact72h, { hours_since_contact: null, priority: "high" })).toBe(false);
    expect(conditionHolds({ field: "unknown", op: "gte", value: 1 }, {})).toBe(false);
  });

  it("rule 4 needs both the status and the payment gap", () => {
    expect(ruleMatches(missedInstalment, { status: "payment_plan", days_since_payment: 31 })).toBe(true);
    expect(ruleMatches(missedInstalment, { status: "negotiating", days_since_payment: 31 })).toBe(false);
  });

  it("operators", () => {
    expect(conditionHolds({ field: "x", op: "lt", value: 70 }, { x: 69.9 })).toBe(true);
    expect(conditionHolds({ field: "x", op: "lt", value: 70 }, { x: 70 })).toBe(false);
    expect(conditionHolds({ field: "s", op: "not_in", value: ["a", "b"] }, { s: "c" })).toBe(true);
    // A type mismatch never holds.
    expect(conditionHolds({ field: "x", op: "gte", value: 1 }, { x: "1" })).toBe(false);
  });

  it("a rule without conditions never fires", () => {
    expect(ruleMatches([], { anything: 1 })).toBe(false);
  });

  it("describes conditions in plain words", () => {
    expect(describeCondition("agency", { field: "sla_compliance_30d", op: "lt", value: 70 })).toBe(
      "SLA compliance over the last 30 days below 70%"
    );
  });
});
