import { desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { dcaAgencies, type NewDcaAgency } from "@/lib/db/schema";
import type { Executor } from "./types";

export async function listAgencies() {
  return db.query.dcaAgencies.findMany({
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
      metrics: {
        orderBy: (m, { desc }) => [desc(m.periodEnd)],
        limit: 1,
      },
    },
  });
}

export async function findAgencyWithDetails(id: string) {
  return db.query.dcaAgencies.findFirst({
    where: eq(dcaAgencies.id, id),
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
        with: {
          customer: {
            columns: {
              id: true,
              name: true,
            },
          },
        },
      },
      metrics: {
        orderBy: (m, { desc }) => [desc(m.periodEnd)],
        limit: 12, // Last 12 periods
      },
    },
  });
}

export async function findAgencyById(id: string) {
  return db.query.dcaAgencies.findFirst({
    where: eq(dcaAgencies.id, id),
  });
}

// The agency a DCA user belongs to.
export async function findAgencyByUserId(userId: string) {
  return db.query.dcaAgencies.findFirst({
    where: eq(dcaAgencies.userId, userId),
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
  id: string,
  values: Partial<NewDcaAgency>,
  executor: Executor = db
) {
  const [updated] = await executor
    .update(dcaAgencies)
    .set(values)
    .where(eq(dcaAgencies.id, id))
    .returning();
  return updated;
}

export async function deleteAgencyById(id: string, executor: Executor = db) {
  await executor.delete(dcaAgencies).where(eq(dcaAgencies.id, id));
}
