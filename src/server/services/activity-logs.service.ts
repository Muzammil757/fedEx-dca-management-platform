import { listActivityLogs as listLogs } from "@/server/repositories/activity-logs.repository";
import type { ListActivityLogsQuery } from "@/server/validation/activity-logs";

export async function listActivityLogs(filters: ListActivityLogsQuery) {
  return listLogs(filters);
}
