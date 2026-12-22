import { z } from "zod";

export const listNotificationsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  // unread=true lists only unread notifications.
  unread: z
    .enum(["true", "false"], { error: "must be true or false" })
    .optional()
    .transform((value) => value === "true"),
  // Paging: notifications created before this time.
  before: z.iso.datetime({ offset: true }).transform((v) => new Date(v)).optional(),
});

export type ListNotificationsQuery = z.output<typeof listNotificationsQuerySchema>;
