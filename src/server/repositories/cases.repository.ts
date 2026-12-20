import { and, desc, eq, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { cases, type NewCase } from "@/lib/db/schema";
import type { ListCasesQuery } from "@/server/validation/cases";
import type { Executor } from "./types";

function filterConditions(filters: ListCasesQuery): SQL[] {
  const conditions: SQL[] = [];
  if (filters.status) conditions.push(eq(cases.status, filters.status));
  if (filters.priority) conditions.push(eq(cases.priority, filters.priority));
  return conditions;
}

// Admin list: every case with customer, agency summary and assigner.
export async function listAllCases(filters: ListCasesQuery) {
  return db.query.cases.findMany({
    where: and(...filterConditions(filters)),
    with: {
      customer: true,
      dcaAgency: {
        columns: {
          id: true,
          agencyName: true,
          status: true,
        },
      },
      assignedByUser: {
        columns: {
          id: true,
          name: true,
        },
      },
    },
    orderBy: [desc(cases.createdAt)],
  });
}

// DCA list: only the agency's cases, with customer.
export async function listAgencyCases(
  dcaAgencyId: string,
  filters: ListCasesQuery
) {
  return db.query.cases.findMany({
    where: and(eq(cases.dcaAgencyId, dcaAgencyId), ...filterConditions(filters)),
    with: {
      customer: true,
    },
    orderBy: [desc(cases.createdAt)],
  });
}

export async function findCaseWithDetails(id: string) {
  return db.query.cases.findFirst({
    where: eq(cases.id, id),
    with: {
      customer: true,
      dcaAgency: true,
      assignedByUser: {
        columns: {
          id: true,
          name: true,
          email: true,
        },
      },
      notes: {
        with: {
          author: {
            columns: {
              id: true,
              name: true,
              role: true,
            },
          },
        },
        orderBy: (notes, { desc }) => [desc(notes.createdAt)],
      },
      payments: {
        orderBy: (payments, { desc }) => [desc(payments.paymentDate)],
      },
      alerts: {
        orderBy: (alerts, { desc }) => [desc(alerts.createdAt)],
        limit: 10,
      },
    },
  });
}

export async function findCaseById(id: string) {
  return db.query.cases.findFirst({
    where: eq(cases.id, id),
  });
}

export async function insertCase(values: NewCase, executor: Executor = db) {
  const [created] = await executor.insert(cases).values(values).returning();
  return created;
}

export async function updateCaseById(
  id: string,
  values: Partial<NewCase>,
  executor: Executor = db
) {
  const [updated] = await executor
    .update(cases)
    .set(values)
    .where(eq(cases.id, id))
    .returning();
  return updated;
}

export async function deleteCaseById(id: string, executor: Executor = db) {
  await executor.delete(cases).where(eq(cases.id, id));
}
