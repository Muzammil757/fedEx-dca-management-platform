import { z } from "zod";
import { agencyStatusEnum, customerSegmentEnum } from "@/lib/db/schema";
import { optionalText } from "./common";

// Percentages stored as decimal(5,2).
const percent = z
  .union([z.number(), z.string().regex(/^\d+(\.\d+)?$/)])
  .transform((value) => Number(value))
  .pipe(z.number().min(0).max(100))
  .transform((value) => value.toFixed(2));

const agencyFields = {
  contactEmail: z.email("Invalid email").nullish(),
  contactPhone: optionalText,
  address: optionalText,
  status: z.enum(agencyStatusEnum.enumValues).optional(),
  // Legacy single value; the service keeps it in step with specializations.
  specialization: z.enum(["commercial", "consumer", "both"]).nullish(),
  specializations: z.array(z.enum(customerSegmentEnum.enumValues)).max(2).optional(),
  // Open cases the agency may hold; auto-allocation skips it at the cap.
  maxActiveCases: z.number().int().min(0).max(100000).optional(),
  performanceTarget: percent.optional(),
  commissionRate: percent.optional(),
  notes: optionalText,
};

export const createAgencyBodySchema = z.object({
  agencyName: z.string().trim().min(1, "Agency name is required"),
  userId: z.uuid("Invalid user id").nullish(),
  ...agencyFields,
});

// Unknown keys are stripped.
export const updateAgencyBodySchema = z.object({
  agencyName: z.string().trim().min(1, "Agency name is required").optional(),
  ...agencyFields,
});

export type CreateAgencyInput = z.output<typeof createAgencyBodySchema>;
export type UpdateAgencyInput = z.output<typeof updateAgencyBodySchema>;
