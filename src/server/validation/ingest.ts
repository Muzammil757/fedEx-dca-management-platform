import { z } from "zod";
import { amount, importRowSchema } from "./import";

// POST /api/v1/ingest/cases. The same fields and rules as a CSV import row
// (src/server/validation/import.ts), plus the account ID from the sending
// system. Amounts may be JSON numbers or numeric strings. Each account is
// validated on its own, so one bad account does not reject the request.
export const INGEST_MAX_ACCOUNTS = 500;
export const INGEST_MAX_BYTES = 1024 * 1024;

const jsonAmount = z
  .union([z.number(), z.string()], { error: "is required" })
  .transform((value) => (typeof value === "number" ? String(value) : value))
  .pipe(amount);

export const ingestAccountSchema = importRowSchema
  .extend({
    external_account_id: z
      .string({ error: "is required" })
      .min(1, "is required")
      .max(100, "is longer than 100 characters")
      .regex(/^[A-Za-z0-9._:\/-]+$/, "may contain only letters, digits and . _ : / -"),
    original_amount: jsonAmount,
    overdue_amount: jsonAmount,
  })
  .strict();

export type IngestAccount = z.output<typeof ingestAccountSchema>;

// The envelope; accounts are checked one by one by the service.
export const ingestBodySchema = z.object({
  accounts: z
    .array(z.unknown(), { error: "accounts must be an array" })
    .min(1, "accounts must hold at least one account")
    .max(INGEST_MAX_ACCOUNTS, `accounts may hold at most ${INGEST_MAX_ACCOUNTS} accounts`),
});

// As in a CSV cell: strings are trimmed, and null or "" means "not sent".
export function normaliseAccount(raw: unknown): unknown {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    const v = typeof value === "string" ? value.trim() : value;
    if (v !== null && v !== "") out[key] = v;
  }
  return out;
}
