import { z } from "zod";
import { casePriorityEnum, userRoleEnum } from "@/lib/db/schema";

export const priorityParamsSchema = z.object({
  priority: z.enum(casePriorityEnum.enumValues),
});

// PUT /api/sla-policies/:priority (admin). Hours: first contact up to 30
// days, resolution up to a year; the first contact must come first.
export const updateSlaPolicyBodySchema = z
  .object({
    firstContactHours: z.number().int().min(1).max(24 * 30),
    resolveHours: z.number().int().min(1).max(24 * 365),
    atRiskPercent: z.number().int().min(10).max(99).default(80),
    alertAtRisk: z.boolean(),
    escalateOnBreach: z.boolean(),
    notifyRoles: z
      .array(z.enum(userRoleEnum.enumValues))
      .max(3)
      .transform((roles) => [...new Set(roles)])
      .refine((roles) => !roles.includes("dca_agent"), "Agents are notified through automation rules"),
  })
  .refine((p) => p.firstContactHours < p.resolveHours, {
    message: "The first-contact window must be shorter than the resolve window",
    path: ["firstContactHours"],
  });

// POST /api/cases/:id/sla-extension (admin): hours added to the resolve
// window, with a reason.
export const slaExtensionBodySchema = z.object({
  hours: z.number().int().min(1).max(24 * 90),
  reason: z.string().trim().min(1, "A reason is required").max(1000),
});

export const listSlaAlertsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  unread: z
    .enum(["true", "false"], { error: "must be true or false" })
    .optional()
    .transform((value) => value === "true"),
  caseId: z.uuid("Invalid case id").optional(),
});

export type UpdateSlaPolicyInput = z.output<typeof updateSlaPolicyBodySchema>;
export type SlaExtensionInput = z.output<typeof slaExtensionBodySchema>;
export type ListSlaAlertsQuery = z.output<typeof listSlaAlertsQuerySchema>;
