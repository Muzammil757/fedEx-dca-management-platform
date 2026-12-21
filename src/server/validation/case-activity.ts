import { z } from "zod";
import { contactChannelEnum, contactOutcomeEnum } from "@/lib/db/schema";
import { dateTime } from "./common";

// 'system' notes are written by the platform, never through the API.
export const NOTE_TYPES = ["general", "contact", "payment", "escalation", "legal"] as const;

export const createNoteBodySchema = z.object({
  content: z.string().trim().min(1, "Note text is required").max(5000),
  noteType: z.enum(NOTE_TYPES).default("general"),
  isPrivate: z.boolean().default(false),
});

// A contact cannot be logged more than a few minutes ahead (clock skew).
const notInFuture = dateTime.refine(
  (date) => date.getTime() <= Date.now() + 5 * 60 * 1000,
  "A contact cannot be logged in the future"
);

export const createContactBodySchema = z.object({
  channel: z.enum(contactChannelEnum.enumValues),
  outcome: z.enum(contactOutcomeEnum.enumValues),
  notes: z.string().trim().max(2000).nullish(),
  attemptedAt: notInFuture.optional(),
});

export const PAYMENT_METHODS = ["cash", "bank_transfer", "upi", "cheque", "card", "other"] as const;

// Above zero, at most two decimals; a number or a numeric string.
const paymentAmount = z
  .union([z.number(), z.string().trim()])
  .transform((value) => String(value))
  .refine((value) => /^\d+(\.\d{1,2})?$/.test(value), "Amount must be a number with at most two decimals")
  .refine((value) => Number(value) > 0, "Amount must be above zero");

export const createPaymentBodySchema = z.object({
  amount: paymentAmount,
  paymentMethod: z.enum(PAYMENT_METHODS),
  paymentDate: dateTime
    .refine((date) => date.getTime() <= Date.now() + 5 * 60 * 1000, "A payment cannot be dated in the future")
    .optional(),
  referenceNumber: z.string().trim().max(100).nullish(),
  notes: z.string().trim().max(2000).nullish(),
});

export type CreatePaymentInput = z.output<typeof createPaymentBodySchema>;
export type CreateNoteInput = z.output<typeof createNoteBodySchema>;
export type CreateContactInput = z.output<typeof createContactBodySchema>;
