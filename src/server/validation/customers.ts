import { z } from "zod";
import { customerSegmentEnum } from "@/lib/db/schema";
import { optionalText } from "./common";

const riskLevel = z.enum(["low", "medium", "high", "critical"]);

const customerFields = {
  email: z.email("Invalid email").nullish(),
  phone: optionalText,
  alternatePhone: optionalText,
  address: optionalText,
  city: optionalText,
  state: optionalText,
  pincode: optionalText,
  creditScore: z.number().int().min(300).max(900).nullish(),
  riskLevel: riskLevel.nullish(),
  segment: z.enum(customerSegmentEnum.enumValues).optional(),
  notes: optionalText,
};

export const createCustomerBodySchema = z.object({
  name: z.string().trim().min(1, "Customer name is required"),
  ...customerFields,
});

// Unknown keys are stripped.
export const updateCustomerBodySchema = z.object({
  name: z.string().trim().min(1, "Customer name is required").optional(),
  ...customerFields,
});

export type CreateCustomerInput = z.output<typeof createCustomerBodySchema>;
export type UpdateCustomerInput = z.output<typeof updateCustomerBodySchema>;
