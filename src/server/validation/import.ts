import { z } from "zod";
import { customerSegmentEnum } from "@/lib/db/schema";

export {
  IMPORT_COLUMNS,
  IMPORT_MAX_BYTES,
  IMPORT_MAX_ROWS,
  IMPORT_REQUIRED_COLUMNS,
  type ImportColumn,
} from "@/lib/import/columns";

export const amount = z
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
  // A new customer's segment (default consumer); existing customers keep theirs.
  segment: z.enum(customerSegmentEnum.enumValues, { error: "must be consumer or commercial" }).optional(),
  original_amount: amount,
  overdue_amount: amount,
  due_date: z.iso.date("must be a date as YYYY-MM-DD").optional(),
  notes: z.string().max(2000, "is longer than 2000 characters").optional(),
});

// Columns accepted in the header but not read: the priority comes from the
// engine (docs/PLAN.md, "Engine decisions"). The import report says so.
export const IMPORT_IGNORED_COLUMNS = {
  priority: "The priority column is ignored: the engine computes each case's priority.",
} as const satisfies Partial<Record<string, string>>;

export type ImportRow = z.output<typeof importRowSchema>;
