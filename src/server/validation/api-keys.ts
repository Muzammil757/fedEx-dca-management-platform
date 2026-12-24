import { z } from "zod";

export const createApiKeyBodySchema = z.object({
  name: z
    .string({ error: "Name is required" })
    .trim()
    .min(1, "Name is required")
    .max(100, "Name is at most 100 characters"),
});

export type CreateApiKeyInput = z.output<typeof createApiKeyBodySchema>;
