// The enterprise's SLA policies, and the computed SLA of case rows
// (docs/PLAN.md section 6). Services load the policies once per request
// and pass the lookup to the mappers and the engine.
import { db } from "@/lib/db";
import type { Case as CaseRow, SlaPolicy } from "@/lib/db/schema";
import type { CaseSla } from "@/lib/data/types";
import {
  computeSla,
  DEFAULT_SLA_POLICIES,
  type SlaCaseInput,
  type SlaPolicyInput,
  type SlaPriority,
  type SlaResult,
} from "@/server/engine/sla";
import { daysBetween } from "@/server/engine/segments";
import { listSlaPoliciesOf } from "@/server/repositories/sla.repository";
import type { Scope } from "@/server/repositories/scope";
import type { Executor } from "@/server/repositories/types";

export type PolicyLookup = (enterpriseOrgId: string, priority: SlaPriority) => SlaPolicyInput;

// Before an enterprise's policies are loaded, or for one without rows.
export const defaultPolicies: PolicyLookup = (_enterprise, priority) => DEFAULT_SLA_POLICIES[priority];

export const toPolicyInput = (row: SlaPolicy): SlaPolicyInput => ({
  priority: row.priority,
  firstContactHours: row.firstContactHours,
  resolveHours: row.resolveHours,
  atRiskPercent: row.atRiskPercent,
});

export function lookupFrom(rows: readonly SlaPolicy[]): PolicyLookup {
  const byKey = new Map(rows.map((row) => [`${row.enterpriseOrgId}|${row.priority}`, toPolicyInput(row)]));
  return (enterprise, priority) => byKey.get(`${enterprise}|${priority}`) ?? DEFAULT_SLA_POLICIES[priority];
}

// The policies of the enterprises owning the given rows, read with the
// caller's scope (a DCA user sees the policies of the cases it holds).
export async function loadPolicyLookup(
  scope: Scope,
  rows: readonly { enterpriseOrgId: string }[],
  executor: Executor = db
): Promise<PolicyLookup> {
  const ids = [...new Set(rows.map((r) => r.enterpriseOrgId))];
  return lookupFrom(await listSlaPoliciesOf(scope, ids, executor));
}

// One enterprise's policies as the engine's map.
export function policyMap(lookup: PolicyLookup, enterpriseOrgId: string): Map<SlaPriority, SlaPolicyInput> {
  return new Map(
    (Object.keys(DEFAULT_SLA_POLICIES) as SlaPriority[]).map((p) => [p, lookup(enterpriseOrgId, p)])
  );
}

export type SlaRow = Pick<
  CaseRow,
  | "status"
  | "priority"
  | "assignedAt"
  | "firstContactAt"
  | "resolvedAt"
  | "closedAt"
  | "statusChangedAt"
  | "slaExtensionHours"
  | "enterpriseOrgId"
>;

export const slaInputOf = (row: SlaRow): SlaCaseInput => ({
  status: row.status,
  priority: row.priority,
  assignedAt: row.assignedAt,
  firstContactAt: row.firstContactAt,
  resolvedAt: row.resolvedAt,
  closedAt: row.closedAt,
  statusChangedAt: row.statusChangedAt,
  slaExtensionHours: row.slaExtensionHours ?? 0,
});

export const slaOfRow = (row: SlaRow, lookup: PolicyLookup, now: Date): SlaResult =>
  computeSla(slaInputOf(row), lookup(row.enterpriseOrgId, row.priority), now);

// Days since the due date (0 without one), as the engine measures ageing.
export const ageingDaysOf = (row: { dueDate: string | null }, now: Date) =>
  row.dueDate ? daysBetween(row.dueDate, now) : 0;

const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;

export function toSlaDto(result: SlaResult, row: SlaRow): CaseSla {
  return {
    status: result.status,
    priority: row.priority,
    firstContactDueAt: iso(result.firstContact?.dueAt),
    firstContactState: result.firstContact?.state ?? null,
    resolveDueAt: iso(result.resolve?.dueAt),
    resolveState: result.resolve?.state ?? null,
    nextDueAt: iso(result.nextDueAt),
    hoursRemaining: result.hoursRemaining,
    breachedAt: iso(result.breachedAt),
    extensionHours: row.slaExtensionHours ?? 0,
  };
}

// The computed fields every case shape carries.
export function computedCaseFields(
  row: SlaRow & { dueDate: string | null },
  lookup: PolicyLookup,
  now = new Date()
) {
  const result = slaOfRow(row, lookup, now);
  return {
    agingDays: ageingDaysOf(row, now),
    slaStatus: result.status,
    slaDeadline: iso(result.nextDueAt),
    timeRemaining: result.hoursRemaining,
    sla: toSlaDto(result, row),
  };
}
