import { z } from "zod";
import {
  casePriorityEnum,
  caseStatusEnum,
} from "@/lib/db/schema";
import { dateOnly, dateTime, money, optionalText } from "./common";

const caseStatus = z.enum(caseStatusEnum.enumValues);
const casePriority = z.enum(casePriorityEnum.enumValues);

export const listCasesQuerySchema = z.object({
  status: caseStatus.optional(),
  priority: casePriority.optional(),
  // active=true leaves out closed and written-off cases.
  active: z
    .enum(["true", "false"], { error: "must be true or false" })
    .optional()
    .transform((value) => value === "true"),
});

// Fields that are derived and may not be sent: the status changes through
// POST /api/cases/:id/status, the paid amount through payments, contact
// fields through contact attempts, and the escalation flag and stage follow
// the status (docs/PLAN.md section 6). The priority comes from the engine
// and the agency from POST /api/cases/:id/allocate (section 5).
const derived = (hint: string) =>
  z.unknown().refine((value) => value === undefined, hint).optional();

const PRIORITY_HINT = "The priority is computed by the engine";
const AGENCY_HINT = "Allocation uses POST /api/cases/:id/allocate";
// Ageing and SLA are computed from the due date and the SLA policies.
const AGEING_HINT = "Ageing is computed from the due date";
const SLA_HINT = "The SLA is computed from the policies; extensions use POST /api/cases/:id/sla-extension";

// New cases start unassigned; the engine scores them on creation.
export const createCaseBodySchema = z.object({
  customerId: z.uuid("Invalid customer id"),
  originalAmount: money,
  overdueAmount: money,
  dcaAgencyId: derived(AGENCY_HINT),
  interestRate: money.nullish(),
  penaltyAmount: money.nullish(),
  priority: derived(PRIORITY_HINT),
  agingDays: derived(AGEING_HINT),
  dueDate: dateOnly.nullish(),
  slaDeadline: derived(SLA_HINT),
  slaStatus: derived(SLA_HINT),
  notes: optionalText,
  tags: z.array(z.string()).optional(),
});

// Other unknown keys are stripped. DCA users may only send DCA_UPDATABLE_FIELDS.
export const updateCaseBodySchema = z.object({
  status: derived("Status changes use POST /api/cases/:id/status"),
  stage: derived("The stage follows the status"),
  isEscalated: derived("Escalation is a status change (POST /api/cases/:id/status)"),
  paidAmount: derived("Payments are recorded with POST /api/cases/:id/payments"),
  lastContact: derived("Contacts are logged with POST /api/cases/:id/contacts"),
  contactAttempts: derived("Contacts are logged with POST /api/cases/:id/contacts"),
  priority: derived(PRIORITY_HINT),
  dcaAgencyId: derived(AGENCY_HINT),
  slaStatus: derived(SLA_HINT),
  slaDeadline: derived(SLA_HINT),
  dueDate: dateOnly.nullish(),
  agingDays: derived(AGEING_HINT),
  overdueAmount: money.optional(),
  isPaused: z.boolean().optional(),
  pauseReason: optionalText,
  nextFollowUp: dateTime.nullish(),
  notes: optionalText,
  tags: z.array(z.string()).optional(),
});

export const DCA_UPDATABLE_FIELDS = ["nextFollowUp", "notes"] as const;

export const changeStatusBodySchema = z.object({
  status: caseStatus,
  reason: z.string().trim().min(1).max(1000).optional(),
});

export type ListCasesQuery = z.output<typeof listCasesQuerySchema>;
export type CreateCaseInput = z.output<typeof createCaseBodySchema>;
export type UpdateCaseInput = z.output<typeof updateCaseBodySchema>;
export type ChangeStatusInput = z.output<typeof changeStatusBodySchema>;
