import { z } from "zod";
import { casePriorityEnum } from "@/lib/db/schema";

export const IMPORT_MAX_BYTES = 1024 * 1024;
export const IMPORT_MAX_ROWS = 500;

// CSV columns (header names are matched case-insensitively; spaces and
// dashes count as underscores). Order does not matter.
export const IMPORT_COLUMNS = [
  "customer_name",
  "customer_email",
  "customer_phone",
  "city",
  "state",
  "risk_level",
  "original_amount",
  "overdue_amount",
  "due_date",
  "priority",
  "notes",
] as const;
export const IMPORT_REQUIRED_COLUMNS = ["customer_name", "original_amount", "overdue_amount"] as const;

export type ImportColumn = (typeof IMPORT_COLUMNS)[number];

const amount = z
  .string({ error: "is required" })
  .regex(/^\d+(\.\d{1,2})?$/, "must be a number with at most two decimals, without separators")
  .refine((value) => Number(value) > 0, "must be above zero");

// One CSV row; empty cells arrive as undefined.
export const importRowSchema = z.object({
  customer_name: z.string({ error: "is required" }).max(255, "is longer than 255 characters"),
  customer_email: z.email("is not a valid email").max(255).optional(),
  customer_phone: z.string().max(50, "is longer than 50 characters").optional(),
  city: z.string().max(100).optional(),
  state: z.string().max(100).optional(),
  risk_level: z.enum(["low", "medium", "high", "critical"], { error: "must be low, medium, high or critical" }).optional(),
  original_amount: amount,
  overdue_amount: amount,
  due_date: z.iso.date("must be a date as YYYY-MM-DD").optional(),
  priority: z.enum(casePriorityEnum.enumValues, { error: "must be critical, high, medium or low" }).optional(),
  notes: z.string().max(2000, "is longer than 2000 characters").optional(),
});

export type ImportRow = z.output<typeof importRowSchema>;
