// Automation rules (docs/PLAN.md section 6): the admin's own, built from
// dropdowns; the daily job runs the active ones (daily-job.service.ts).
import { db } from "@/lib/db";
import type { AutomationRule } from "@/lib/db/schema";
import {
  describeAction,
  describeCondition,
  type Action,
  type Condition,
} from "@/lib/automation/rules";
import { AGENCY_COMPLIANCE_MIN_CASES } from "@/server/engine/sla";
import { notFound } from "@/server/errors";
import {
  deleteAutomationRule,
  findAutomationRule,
  insertAutomationRule,
  listAutomationRules,
  updateAutomationRule,
} from "@/server/repositories/automation-rules.repository";
import { scoped } from "@/server/repositories/scope";
import {
  actionsSchemaFor,
  conditionsSchemaFor,
  type CreateRuleInput,
  type UpdateRuleInput,
} from "@/server/validation/automation-rules";
import type { AuthUser } from "./auth.service";
import { recordActivity } from "./audit.service";

export function toRuleDto(r: AutomationRule) {
  const conditions = r.conditions as Condition[];
  const actions = r.actions as Action[];
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    subject: r.subject,
    conditions,
    actions,
    active: r.active,
    seeded: r.seedKey !== null,
    summary: {
      when: conditions.map((c) => describeCondition(r.subject, c)),
      then: actions.map(describeAction),
    },
    lastRunAt: r.lastRunAt?.toISOString() ?? null,
    lastRunSummary: r.lastRunSummary ?? null,
    createdAt: (r.createdAt ?? new Date()).toISOString(),
    updatedAt: (r.updatedAt ?? new Date()).toISOString(),
  };
}

export async function listRules(admin: AuthUser) {
  const rows = await listAutomationRules(scoped(admin));
  return {
    rules: rows.map(toRuleDto),
    // Shown in the rule builder next to the agency compliance field.
    notes: {
      agencyComplianceMinCases: AGENCY_COMPLIANCE_MIN_CASES,
    },
  };
}

export async function createRule(admin: AuthUser, input: CreateRuleInput) {
  return db.transaction(async (tx) => {
    const row = await insertAutomationRule(
      {
        enterpriseOrgId: admin.orgId,
        name: input.name,
        description: input.description ?? null,
        subject: input.subject,
        conditions: input.conditions,
        actions: input.actions,
        active: input.active,
        createdBy: admin.id,
        updatedBy: admin.id,
      },
      tx
    );
    await recordActivity(
      {
        user: admin,
        action: "create",
        entityType: "automation_rule",
        entityId: row.id,
        entityName: row.name,
        description: `Created automation rule "${row.name}"`,
        newValues: { subject: row.subject, conditions: input.conditions, actions: input.actions, active: row.active },
      },
      tx
    );
    return toRuleDto(row);
  });
}

export async function updateRule(admin: AuthUser, id: string, input: UpdateRuleInput) {
  const scope = scoped(admin);
  return db.transaction(async (tx) => {
    const existing = await findAutomationRule(scope, id, tx);
    if (!existing) throw notFound("Rule not found");
    const values = {
      ...(input.name !== undefined && { name: input.name }),
      ...(input.description !== undefined && { description: input.description ?? null }),
      ...(input.active !== undefined && { active: input.active }),
      ...(input.conditions !== undefined && { conditions: conditionsSchemaFor(existing.subject).parse(input.conditions) }),
      ...(input.actions !== undefined && { actions: actionsSchemaFor(existing.subject).parse(input.actions) }),
      updatedBy: admin.id,
      updatedAt: new Date(),
    };
    const row = await updateAutomationRule(scope, id, values, tx);
    const { updatedBy: _by, updatedAt: _at, ...changed } = values;
    await recordActivity(
      {
        user: admin,
        action: "update",
        entityType: "automation_rule",
        entityId: id,
        entityName: row.name,
        description:
          input.active !== undefined && Object.keys(changed).length === 1
            ? `${input.active ? "Activated" : "Deactivated"} automation rule "${row.name}"`
            : `Updated automation rule "${row.name}"`,
        oldValues: Object.fromEntries(Object.keys(changed).map((k) => [k, existing[k as keyof AutomationRule]])),
        newValues: changed,
      },
      tx
    );
    return toRuleDto(row);
  });
}

export async function deleteRule(admin: AuthUser, id: string) {
  const scope = scoped(admin);
  await db.transaction(async (tx) => {
    const existing = await findAutomationRule(scope, id, tx);
    if (!existing) throw notFound("Rule not found");
    await deleteAutomationRule(scope, id, tx);
    await recordActivity(
      {
        user: admin,
        action: "delete",
        entityType: "automation_rule",
        entityId: id,
        entityName: existing.name,
        description: `Deleted automation rule "${existing.name}"`,
        oldValues: { subject: existing.subject, conditions: existing.conditions, actions: existing.actions },
      },
      tx
    );
  });
}
