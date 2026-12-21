import { and, desc, eq, gte, lte, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { activityLogs, type NewActivityLog } from "@/lib/db/schema";
import type { ListActivityLogsQuery } from "@/server/validation/activity-logs";
import type { Scope } from "./scope";
import type { Executor } from "./types";

export async function insertActivityLog(
  values: NewActivityLog,
  executor: Executor = db
) {
  await executor.insert(activityLogs).values(values);
}

export async function listActivityLogs(
  scope: Scope,
  filters: ListActivityLogsQuery
) {
  const conditions: SQL[] = [scope.activityLogs()];
  if (filters.userId) conditions.push(eq(activityLogs.userId, filters.userId));
  if (filters.entityType)
    conditions.push(eq(activityLogs.entityType, filters.entityType));
  if (filters.action) conditions.push(eq(activityLogs.action, filters.action));
  if (filters.startDate)
    conditions.push(gte(activityLogs.createdAt, filters.startDate));
  if (filters.endDate)
    conditions.push(lte(activityLogs.createdAt, filters.endDate));

  return db.query.activityLogs.findMany({
    where: and(...conditions),
    orderBy: [desc(activityLogs.createdAt)],
    limit: filters.limit,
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
