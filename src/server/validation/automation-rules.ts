import { z } from "zod";
import type { AutomationSubject } from "@/lib/db/schema";
import {
  ACTIONS_FOR,
  ENUM_OPS,
  NOTIFY_ROLES_FOR,
  NUMBER_OPS,
  fieldsFor,
  type Action,
  type Condition,
} from "@/lib/automation/rules";

// Conditions and actions come only from the fixed lists the rule builder
// offers (src/lib/automation/rules.ts), checked against the rule's subject.

function conditionSchema(subject: AutomationSubject) {
  const fields = fieldsFor(subject);
  return z
    .object({
      field: z.string(),
      op: z.string(),
      value: z.union([z.number(), z.string(), z.array(z.string()).min(1).max(10)]),
    })
    .superRefine((c, ctx) => {
      const def = fields[c.field];
      if (!def) {
        ctx.addIssue({ code: "custom", path: ["field"], message: `Unknown field for a ${subject} rule: ${c.field}` });
        return;
      }
      if (def.kind === "number") {
        if (!(NUMBER_OPS as readonly string[]).includes(c.op)) {
          ctx.addIssue({ code: "custom", path: ["op"], message: `Use one of ${NUMBER_OPS.join(", ")} with ${c.field}` });
        }
        if (typeof c.value !== "number" || !Number.isFinite(c.value) || c.value < def.min || c.value > def.max) {
          ctx.addIssue({ code: "custom", path: ["value"], message: `${c.field} takes a number from ${def.min} to ${def.max}` });
        }
        return;
      }
      if (!(ENUM_OPS as readonly string[]).includes(c.op)) {
        ctx.addIssue({ code: "custom", path: ["op"], message: `Use one of ${ENUM_OPS.join(", ")} with ${c.field}` });
        return;
      }
      const values = Array.isArray(c.value) ? c.value : [c.value];
      const single = c.op === "eq";
      if (single !== !Array.isArray(c.value) || values.some((v) => typeof v !== "string" || !def.options.includes(v))) {
        ctx.addIssue({
          code: "custom",
          path: ["value"],
          message: `${c.field} takes ${single ? "one of" : "a list of"}: ${def.options.join(", ")}`,
        });
      }
    })
    .transform((c) => c as Condition);
}

function actionSchema(subject: AutomationSubject) {
  const action = z.discriminatedUnion("type", [
    z.object({ type: z.literal("escalate") }),
    z.object({ type: z.literal("set_status"), status: z.literal("negotiating") }),
    z.object({ type: z.literal("flag_for_review") }),
    z.object({ type: z.literal("flag_agency") }),
    z.object({ type: z.literal("notify"), role: z.enum(["enterprise_admin", "dca_manager", "assigned_agent"]) }),
  ]);
  return action
    .superRefine((a, ctx) => {
      if (!ACTIONS_FOR[subject].includes(a.type)) {
        ctx.addIssue({ code: "custom", path: ["type"], message: `A ${subject} rule cannot ${a.type}` });
      }
      if (a.type === "notify" && !NOTIFY_ROLES_FOR[subject].includes(a.role)) {
        ctx.addIssue({ code: "custom", path: ["role"], message: `A ${subject} rule cannot notify ${a.role}` });
      }
    })
    .transform((a) => a as Action);
}

const key = (value: unknown) => JSON.stringify(value);
const noDuplicates = <T>(items: T[]) => new Set(items.map(key)).size === items.length;

export const conditionsSchemaFor = (subject: AutomationSubject) =>
  z.array(conditionSchema(subject)).min(1, "Add at least one condition").max(5)
    .refine((list) => noDuplicates(list.map((c) => c.field)), "Use each field once");

export const actionsSchemaFor = (subject: AutomationSubject) =>
  z.array(actionSchema(subject)).min(1, "Add at least one action").max(5)
    .refine(noDuplicates, "Each action once");

const common = {
  name: z.string().trim().min(1, "A name is required").max(120),
  description: z.string().trim().max(500).nullish(),
  active: z.boolean().default(true),
};

export const createRuleBodySchema = z.discriminatedUnion("subject", [
  z.object({ ...common, subject: z.literal("case"), conditions: conditionsSchemaFor("case"), actions: actionsSchemaFor("case") }),
  z.object({ ...common, subject: z.literal("agency"), conditions: conditionsSchemaFor("agency"), actions: actionsSchemaFor("agency") }),
]);

// The subject cannot change; conditions and actions are checked against
// the rule's subject in the service with the schemas above.
export const updateRuleBodySchema = z.object({
  name: common.name.optional(),
  description: common.description,
  active: z.boolean().optional(),
  conditions: z.array(z.unknown()).optional(),
  actions: z.array(z.unknown()).optional(),
  subject: z.unknown().refine((v) => v === undefined, "The subject of a rule cannot change").optional(),
});

export type CreateRuleInput = z.output<typeof createRuleBodySchema>;
export type UpdateRuleInput = z.output<typeof updateRuleBodySchema>;
