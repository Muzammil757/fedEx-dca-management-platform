import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  allocationDecisions,
  type NewAllocationDecision,
} from "@/lib/db/schema";
import type { Scope } from "./scope";
import type { Executor } from "./types";

// Decisions are written by the allocation service for a case it has
// already found through the caller's scope.
export async function insertAllocationDecisions(
  values: NewAllocationDecision[],
  executor: Executor = db
) {
  if (values.length === 0) return [];
  return executor.insert(allocationDecisions).values(values).returning();
}

// A case's decisions, newest first, scoped through the case.
export async function listAllocationDecisions(scope: Scope, caseId: string) {
  return db.query.allocationDecisions.findMany({
    where: and(eq(allocationDecisions.caseId, caseId), scope.allocationDecisions()),
    orderBy: [desc(allocationDecisions.createdAt)],
    with: {
      chosenAgency: { columns: { id: true, agencyName: true } },
      decidedByUser: { columns: { id: true, name: true, role: true } },
    },
  });
}
