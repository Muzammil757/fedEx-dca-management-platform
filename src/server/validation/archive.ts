import { z } from "zod";

// GET /api/cases/archive: one page of closed cases, newest first.
export const listArchiveQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(10),
});

export type ListArchiveQuery = z.output<typeof listArchiveQuerySchema>;
