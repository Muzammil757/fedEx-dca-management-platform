import { and, count, desc, eq, gte, lte, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { activityLogs, type NewActivityLog } from "@/lib/db/schema";
import type { ActivityLogFilters, ListActivityLogsQuery } from "@/server/validation/activity-logs";
import type { Scope } from "./scope";
import type { Executor } from "./types";

export async function insertActivityLog(
  values: NewActivityLog,
  executor: Executor = db
) {
  await executor.insert(activityLogs).values(values);
}

function logConditions(scope: Scope, filters: ActivityLogFilters) {
  const conditions: SQL[] = [scope.activityLogs()];
  if (filters.userId) conditions.push(eq(activityLogs.userId, filters.userId));
  if (filters.entityType)
    conditions.push(eq(activityLogs.entityType, filters.entityType));
  if (filters.entityId) conditions.push(eq(activityLogs.entityId, filters.entityId));
  if (filters.action) conditions.push(eq(activityLogs.action, filters.action));
  if (filters.startDate)
    conditions.push(gte(activityLogs.createdAt, filters.startDate));
  if (filters.endDate)
    conditions.push(lte(activityLogs.createdAt, filters.endDate));
  return and(...conditions);
}

export async function countActivityLogs(scope: Scope, filters: ActivityLogFilters) {
  const [row] = await db
    .select({ n: count() })
    .from(activityLogs)
    .where(logConditions(scope, filters));
  return row?.n ?? 0;
}

// Newest first; offset paging for the audit log viewer, and up to `limit`
// rows for the CSV export.
export async function listActivityLogs(
  scope: Scope,
  filters: ActivityLogFilters & Partial<Pick<ListActivityLogsQuery, "limit" | "offset">>
) {
  return db.query.activityLogs.findMany({
    where: logConditions(scope, filters),
    orderBy: [desc(activityLogs.createdAt), desc(activityLogs.id)],
    limit: filters.limit,
    offset: filters.offset,
    with: {
      user: {
        columns: {
          id: true,
          name: true,
          email: true,
          role: true,
        },
      },
    },
  });
}

// Audit rows about one case, for its timeline (scope.caseTimeline decides
// which orgs' rows a DCA user sees).
export async function listCaseAuditRows(scope: Scope, caseId: string) {
  return db.query.activityLogs.findMany({
    where: and(eq(activityLogs.entityId, caseId), scope.caseTimeline()),
    orderBy: [desc(activityLogs.createdAt)],
    limit: 200,
    with: {
      user: { columns: { id: true, name: true, role: true } },
    },
  });
}
