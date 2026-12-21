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

export type CreateNoteInput = z.output<typeof createNoteBodySchema>;
export type CreateContactInput = z.output<typeof createContactBodySchema>;
