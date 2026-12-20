import { listActivityLogs as listLogs } from "@/server/repositories/activity-logs.repository";
import { scoped } from "@/server/repositories/scope";
import type { ListActivityLogsQuery } from "@/server/validation/activity-logs";
import type { AuthUser } from "./auth.service";

// Enterprise: rows about its data or by its users; DCA manager: its org's
// rows; DCA agent: its own rows.
export async function listActivityLogs(
  user: AuthUser,
  filters: ListActivityLogsQuery
) {
  return listLogs(scoped(user), filters);
}
