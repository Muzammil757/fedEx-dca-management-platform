import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  completedCasesArchive,
  type NewCompletedCaseArchive,
} from "@/lib/db/schema";
import type { Scope } from "./scope";
import type { Executor } from "./types";

export async function listArchivedCases(scope: Scope, limit = 100) {
  return db.query.completedCasesArchive.findMany({
    where: scope.archive(),
    orderBy: [desc(completedCasesArchive.closedAt)],
    limit,
  });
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
