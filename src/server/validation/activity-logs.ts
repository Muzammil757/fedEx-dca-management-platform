import { z } from "zod";

export const listActivityLogsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(50),
  userId: z.uuid("Invalid user id").optional(),
  entityType: z.string().trim().min(1).max(50).optional(),
  action: z.string().trim().min(1).max(50).optional(),
  startDate: z.coerce.date().optional(),
  endDate: z.coerce.date().optional(),
});

export type ListActivityLogsQuery = z.output<typeof listActivityLogsQuerySchema>;
