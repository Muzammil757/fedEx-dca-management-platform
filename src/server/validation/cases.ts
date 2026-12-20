import { z } from "zod";
import {
  casePriorityEnum,
  caseStageEnum,
  caseStatusEnum,
} from "@/lib/db/schema";
import { dateOnly, dateTime, money, optionalText } from "./common";

const caseStatus = z.enum(caseStatusEnum.enumValues);
const casePriority = z.enum(casePriorityEnum.enumValues);
const caseStage = z.enum(caseStageEnum.enumValues);
const slaStatus = z.enum(["on-track", "at-risk", "breached"]);

export const listCasesQuerySchema = z.object({
  status: caseStatus.optional(),
  priority: casePriority.optional(),
});

export const createCaseBodySchema = z.object({
  customerId: z.uuid("Invalid customer id"),
  originalAmount: money,
  overdueAmount: money,
  dcaAgencyId: z.uuid("Invalid DCA agency id").nullish(),
  interestRate: money.nullish(),
  penaltyAmount: money.nullish(),
  priority: casePriority.optional(),
  agingDays: z.number().int().nonnegative().optional(),
  dueDate: dateOnly.nullish(),
  slaDeadline: dateTime.nullish(),
  notes: optionalText,
  tags: z.array(z.string()).optional(),
});

// Unknown keys are stripped. DCA users may only send DCA_UPDATABLE_FIELDS.
export const updateCaseBodySchema = z.object({
  status: caseStatus.optional(),
  priority: casePriority.optional(),
  stage: caseStage.optional(),
  slaStatus: slaStatus.optional(),
  slaDeadline: dateTime.nullish(),
  dueDate: dateOnly.nullish(),
  agingDays: z.number().int().nonnegative().optional(),
  overdueAmount: money.optional(),
  paidAmount: money.optional(),
  isEscalated: z.boolean().optional(),
  isPaused: z.boolean().optional(),
  pauseReason: optionalText,
  lastContact: dateTime.nullish(),
  nextFollowUp: dateTime.nullish(),
  contactAttempts: z.number().int().nonnegative().optional(),
  notes: optionalText,
  tags: z.array(z.string()).optional(),
  dcaAgencyId: z.uuid("Invalid DCA agency id").nullable().optional(),
});

export const DCA_UPDATABLE_FIELDS = [
  "status",
  "stage",
  "lastContact",
  "nextFollowUp",
  "contactAttempts",
  "notes",
  "paidAmount",
] as const;

export type ListCasesQuery = z.output<typeof listCasesQuerySchema>;
export type CreateCaseInput = z.output<typeof createCaseBodySchema>;
export type UpdateCaseInput = z.output<typeof updateCaseBodySchema>;
