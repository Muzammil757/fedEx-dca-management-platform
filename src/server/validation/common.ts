import { z } from "zod";

export const idParamsSchema = z.object({
  id: z.uuid("Invalid id"),
});

// Decimal columns are strings in Drizzle; accept a number or a numeric string.
export const money = z
  .union([
    z.number().nonnegative(),
    z.string().regex(/^\d+(\.\d+)?$/, "Must be a non-negative number"),
  ])
  .transform((value) => String(value));

// ISO date-time string -> Date (timestamp columns).
export const dateTime = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value));

// "YYYY-MM-DD" (date columns stay strings).
export const dateOnly = z.iso.date();

export const optionalText = z.string().trim().nullish();
