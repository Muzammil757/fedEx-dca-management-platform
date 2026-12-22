import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { dcaAgencies, type NewDcaAgency } from "@/lib/db/schema";
import type { Scope } from "./scope";
import type { Executor } from "./types";

export async function listAgencies(scope: Scope) {
  return db.query.dcaAgencies.findMany({
    where: scope.agencies(),
    orderBy: [desc(dcaAgencies.createdAt)],
    with: {
      user: {
        columns: {
          id: true,
          name: true,
          email: true,
          lastLogin: true,
        },
      },
      // Snapshots are per enterprise: only the caller's own figures.
      metrics: {
        where: scope.performanceMetrics(),
        orderBy: (m, { desc }) => [desc(m.periodEnd)],
        limit: 1,
      },
    },
  });
}

// Metrics come only through the scoped agency; its cases are filtered by
// the caller's case scope (an enterprise sees only its own cases there).
export async function findAgencyWithDetails(scope: Scope, id: string) {
  return db.query.dcaAgencies.findFirst({
    where: and(eq(dcaAgencies.id, id), scope.agencies()),
    with: {
      user: {
        columns: {
          id: true,
          name: true,
          email: true,
          phone: true,
          lastLogin: true,
        },
      },
      cases: {
        where: scope.cases(),
        with: {
          customer: {
            columns: {
              id: true,
              name: true,
            },
          },
        },
      },
      // Snapshots are per enterprise: only the caller's own figures.
      metrics: {
        where: scope.performanceMetrics(),
        orderBy: (m, { desc }) => [desc(m.periodEnd)],
        limit: 12, // Last 12 periods
      },
    },
  });
}

export async function findAgencyById(scope: Scope, id: string) {
  return db.query.dcaAgencies.findFirst({
    where: and(eq(dcaAgencies.id, id), scope.agencies()),
  });
}

export async function insertAgency(
  values: NewDcaAgency,
  executor: Executor = db
) {
  const [created] = await executor
    .insert(dcaAgencies)
    .values(values)
    .returning();
  return created;
}

export async function updateAgencyById(
  scope: Scope,
  id: string,
  values: Partial<NewDcaAgency>,
  executor: Executor = db
) {
  const [updated] = await executor
    .update(dcaAgencies)
    .set(values)
    .where(and(eq(dcaAgencies.id, id), scope.agencies()))
    .returning();
  return updated;
}

export async function deleteAgencyById(
  scope: Scope,
  id: string,
  executor: Executor = db
) {
  await executor
    .delete(dcaAgencies)
    .where(and(eq(dcaAgencies.id, id), scope.agencies()));
}
