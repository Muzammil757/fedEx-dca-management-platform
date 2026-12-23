// Automation rules ("if X then Y", docs/PLAN.md section 6): the fixed list
// of fields, operators and actions the rule builder offers, and the pure
// evaluation the daily job uses. Free of server imports: the rule builder
// page uses the same definitions, the API validates against them
// (src/server/validation/automation-rules.ts).
import type { AutomationSubject, UserRole } from "@/lib/db/schema";

export const PRIORITIES = ["critical", "high", "medium", "low"] as const;
export const RULE_STATUSES = [
  "allocated",
  "contacted",
  "negotiating",
  "payment_plan",
  "escalated",
  "legal_review",
] as const;

type NumberField = { kind: "number"; label: string; unit: string; min: number; max: number };
type EnumField = { kind: "enum"; label: string; options: readonly string[] };
export type FieldDef = NumberField | EnumField;

export const CASE_FIELDS = {
  hours_since_contact: {
    kind: "number",
    label: "Hours since last contact (or allocation)",
    unit: "hours",
    min: 1,
    max: 24 * 365,
  },
  failed_contact_streak: {
    kind: "number",
    label: "Failed contacts in a row",
    unit: "contacts",
    min: 1,
    max: 50,
  },
  days_since_payment: {
    kind: "number",
    label: "Days since last payment (or since the status changed)",
    unit: "days",
    min: 1,
    max: 365,
  },
  priority: { kind: "enum", label: "Priority", options: PRIORITIES },
  status: { kind: "enum", label: "Status", options: RULE_STATUSES },
} as const satisfies Record<string, FieldDef>;

export const AGENCY_FIELDS = {
  sla_compliance_30d: {
    kind: "number",
    label: "SLA compliance over the last 30 days",
    unit: "%",
    min: 0,
    max: 100,
  },
} as const satisfies Record<string, FieldDef>;

export type CaseField = keyof typeof CASE_FIELDS;
export type AgencyField = keyof typeof AGENCY_FIELDS;

export const NUMBER_OPS = ["gte", "gt", "lte", "lt", "eq"] as const;
export const ENUM_OPS = ["eq", "in", "not_in"] as const;
export type NumberOp = (typeof NUMBER_OPS)[number];
export type EnumOp = (typeof ENUM_OPS)[number];

export const OP_LABELS: Record<NumberOp | EnumOp, string> = {
  gte: "at least",
  gt: "more than",
  lte: "at most",
  lt: "below",
  eq: "is",
  in: "is one of",
  not_in: "is not one of",
};

export type Condition =
  | { field: string; op: NumberOp; value: number }
  | { field: string; op: EnumOp; value: string | string[] };

export const NOTIFY_ROLES = ["enterprise_admin", "dca_manager", "assigned_agent"] as const;
export type NotifyRole = (typeof NOTIFY_ROLES)[number];

export type Action =
  | { type: "escalate" }
  | { type: "set_status"; status: "negotiating" }
  | { type: "flag_for_review" }
  | { type: "flag_agency" }
  | { type: "notify"; role: NotifyRole };

export type ActionType = Action["type"];

// Which actions a rule on each subject may take.
export const ACTIONS_FOR: Record<AutomationSubject, readonly ActionType[]> = {
  case: ["escalate", "set_status", "flag_for_review", "notify"],
  agency: ["flag_agency", "notify"],
};
export const NOTIFY_ROLES_FOR: Record<AutomationSubject, readonly NotifyRole[]> = {
  case: NOTIFY_ROLES,
  agency: ["enterprise_admin", "dca_manager"],
};

export const ACTION_LABELS: Record<ActionType, string> = {
  escalate: "Escalate the case",
  set_status: "Move the case back to Negotiating",
  flag_for_review: "Put the case on the agency's review list",
  flag_agency: "Flag the agency (stops auto-allocation)",
  notify: "Notify",
};

export const NOTIFY_ROLE_LABELS: Record<NotifyRole, string> = {
  enterprise_admin: "the enterprise admins",
  dca_manager: "the DCA Manager(s)",
  assigned_agent: "the assigned agent",
};

export const fieldsFor = (subject: AutomationSubject): Record<string, FieldDef> =>
  subject === "case" ? CASE_FIELDS : AGENCY_FIELDS;

// The facts a rule is evaluated against; null when a fact does not apply
// (e.g. hours since contact on an unassigned case), which makes any
// condition on it false.
export type Facts = Record<string, number | string | null>;

export function conditionHolds(condition: Condition, facts: Facts): boolean {
  const fact = facts[condition.field];
  if (fact === null || fact === undefined) return false;
  const { op, value } = condition;
  if (typeof fact === "number" && typeof value === "number") {
    switch (op) {
      case "gte": return fact >= value;
      case "gt": return fact > value;
      case "lte": return fact <= value;
      case "lt": return fact < value;
      case "eq": return fact === value;
      default: return false;
    }
  }
  if (typeof fact === "string") {
    const list = Array.isArray(value) ? value : [String(value)];
    switch (op) {
      case "eq": return fact === String(value);
      case "in": return list.includes(fact);
      case "not_in": return !list.includes(fact);
      default: return false;
    }
  }
  return false;
}

// All conditions must hold; a rule with no conditions never fires.
export function ruleMatches(conditions: readonly Condition[], facts: Facts): boolean {
  return conditions.length > 0 && conditions.every((c) => conditionHolds(c, facts));
}

// Plain-words summary for the rule list and the audit log.
export function describeCondition(subject: AutomationSubject, c: Condition): string {
  const def = fieldsFor(subject)[c.field];
  const label = def?.label ?? c.field;
  const value = Array.isArray(c.value) ? c.value.join(", ") : String(c.value);
  const unit = def?.kind === "number" ? (def.unit === "%" ? "%" : ` ${def.unit}`) : "";
  return `${label} ${OP_LABELS[c.op]} ${value}${unit}`;
}

export function describeAction(a: Action): string {
  return a.type === "notify" ? `Notify ${NOTIFY_ROLE_LABELS[a.role]}` : ACTION_LABELS[a.type];
}

// Who gets which role's notification (UserRole of the recipients).
export const RECIPIENT_ROLE: Record<NotifyRole, UserRole> = {
  enterprise_admin: "enterprise_admin",
  dca_manager: "dca_manager",
  assigned_agent: "dca_agent",
};
