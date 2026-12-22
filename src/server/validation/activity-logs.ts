import { z } from "zod";

const filters = {
  userId: z.uuid("Invalid user id").optional(),
  entityType: z.string().trim().min(1).max(50).optional(),
  entityId: z.uuid("Invalid entity id").optional(),
  action: z.string().trim().min(1).max(50).optional(),
  startDate: z.coerce.date().optional(),
  endDate: z.coerce.date().optional(),
};

export const listActivityLogsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(50),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  ...filters,
});

// CSV export (admin): the same filters, no paging.
export const exportActivityLogsQuerySchema = z.object(filters);

export type ActivityLogFilters = z.output<typeof exportActivityLogsQuerySchema>;
export type ListActivityLogsQuery = z.output<typeof listActivityLogsQuerySchema>;
