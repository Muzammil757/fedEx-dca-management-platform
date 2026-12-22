import { and, count, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  completedCasesArchive,
  type NewCompletedCaseArchive,
} from "@/lib/db/schema";
import type { Scope } from "./scope";
import type { Executor } from "./types";

// One page, newest first; the id breaks ties so pages do not overlap.
export async function listArchivedCases(scope: Scope, page: { limit: number; offset: number }) {
  return db.query.completedCasesArchive.findMany({
    where: scope.archive(),
    orderBy: [desc(completedCasesArchive.closedAt), desc(completedCasesArchive.id)],
    limit: page.limit,
    offset: page.offset,
  });
}

export async function countArchivedCases(scope: Scope) {
  const [row] = await db.select({ total: count() }).from(completedCasesArchive).where(scope.archive());
  return row?.total ?? 0;
}

// The service writes the row while closing a case it has locked.
export async function insertArchiveRow(
  values: NewCompletedCaseArchive,
  executor: Executor = db
) {
  const [created] = await executor.insert(completedCasesArchive).values(values).returning();
  return created;
}

// Deleting a case removes its archive row too (the archive has no foreign key).
export async function deleteArchiveRowsForCase(
  scope: Scope,
  caseId: string,
  executor: Executor = db
) {
  await executor
    .delete(completedCasesArchive)
    .where(and(eq(completedCasesArchive.originalCaseId, caseId), scope.archive()));
}
