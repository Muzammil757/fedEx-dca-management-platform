import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { caseNotes, type NewCaseNote } from "@/lib/db/schema";
import type { Scope } from "./scope";
import type { Executor } from "./types";

// A case's notes the user may see (private notes only for the enterprise).
export async function listCaseNotes(scope: Scope, caseId: string) {
  return db.query.caseNotes.findMany({
    where: and(eq(caseNotes.caseId, caseId), scope.caseNotes()),
    with: {
      author: { columns: { id: true, name: true, role: true } },
    },
    orderBy: [desc(caseNotes.createdAt)],
  });
}

// The service checks the parent case through the scope before inserting.
export async function insertCaseNote(values: NewCaseNote, executor: Executor = db) {
  const [created] = await executor.insert(caseNotes).values(values).returning();
  return created;
}
