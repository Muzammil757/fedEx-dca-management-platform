import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { contactAttempts, type NewContactAttempt } from "@/lib/db/schema";
import type { Scope } from "./scope";
import type { Executor } from "./types";

export async function listContactAttempts(scope: Scope, caseId: string) {
  return db.query.contactAttempts.findMany({
    where: and(eq(contactAttempts.caseId, caseId), scope.contactAttempts()),
    with: {
      agent: { columns: { id: true, name: true, role: true } },
    },
    orderBy: [desc(contactAttempts.attemptedAt)],
  });
}

// The service checks (and locks) the parent case through the scope first.
export async function insertContactAttempt(
  values: NewContactAttempt,
  executor: Executor = db
) {
  const [created] = await executor.insert(contactAttempts).values(values).returning();
  return created;
}
