import { and, asc, desc, eq, inArray, notInArray, sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { cases, type NewCase } from "@/lib/db/schema";
import { FINISHED_STATUSES } from "@/lib/workflow/case-workflow";
import type { ListCasesQuery } from "@/server/validation/cases";
import type { Scope } from "./scope";
import type { Executor, Tx } from "./types";

function filterConditions(filters: ListCasesQuery): SQL[] {
  const conditions: SQL[] = [];
  if (filters.status) conditions.push(eq(cases.status, filters.status));
  if (filters.priority) conditions.push(eq(cases.priority, filters.priority));
  if (filters.active) conditions.push(notInArray(cases.status, [...FINISHED_STATUSES]));
  return conditions;
}

// Cases the user may see, with customer, agency summary and assigner.
export async function listCases(scope: Scope, filters: ListCasesQuery) {
  return db.query.cases.findMany({
    where: and(scope.cases(), ...filterConditions(filters)),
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
    orderBy: [desc(cases.updatedAt)],
  });
}

// Notes, contacts, payments and alerts come only through the scoped case,
// and each child list is scoped again (private notes are enterprise-only).
export async function findCaseWithDetails(scope: Scope, id: string) {
  return db.query.cases.findFirst({
    where: and(eq(cases.id, id), scope.cases()),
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
      assignedAgent: {
        columns: {
          id: true,
          name: true,
          role: true,
        },
      },
      contacts: {
        where: scope.contactAttempts(),
        with: {
          agent: { columns: { id: true, name: true, role: true } },
        },
        orderBy: (attempts, { desc }) => [desc(attempts.attemptedAt)],
      },
      caseNotes: {
        where: scope.caseNotes(),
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
        where: scope.payments(),
        orderBy: (payments, { desc }) => [desc(payments.paymentDate)],
      },
      alerts: {
        orderBy: (alerts, { desc }) => [desc(alerts.createdAt)],
        limit: 10,
      },
    },
  });
}

export async function findCaseById(scope: Scope, id: string) {
  return db.query.cases.findFirst({
    where: and(eq(cases.id, id), scope.cases()),
  });
}

// Inside a transaction: reads the case and locks its row until commit, so
// concurrent status changes and payments on the same case run one at a time.
export async function findCaseForUpdate(scope: Scope, id: string, tx: Tx) {
  const [row] = await tx
    .select()
    .from(cases)
    .where(and(eq(cases.id, id), scope.cases()))
    .for("update");
  return row;
}

// One ingestion request per enterprise at a time, so two requests with the
// same new account ID cannot both create it.
export async function lockEnterpriseIngestion(enterpriseOrgId: string, tx: Tx) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"ingest:" + enterpriseOrgId}))`);
}

// Inside a transaction: the cases with these external account IDs
// (ingestion API), locked until commit, in id order.
export async function findCasesByExternalIdsForUpdate(scope: Scope, externalIds: string[], tx: Tx) {
  if (externalIds.length === 0) return [];
  return tx
    .select()
    .from(cases)
    .where(and(scope.cases(), inArray(cases.externalAccountId, externalIds)))
    .orderBy(asc(cases.id))
    .for("update");
}

// New cases are created by the service for the caller's own enterprise.
export async function insertCase(values: NewCase, executor: Executor = db) {
  const [created] = await executor.insert(cases).values(values).returning();
  return created;
}

export async function insertCases(values: NewCase[], executor: Executor = db) {
  if (values.length === 0) return [];
  return executor.insert(cases).values(values).returning({ id: cases.id, caseNumber: cases.caseNumber });
}

export async function updateCaseById(
  scope: Scope,
  id: string,
  values: Partial<NewCase>,
  executor: Executor = db
) {
  const [updated] = await executor
    .update(cases)
    .set(values)
    .where(and(eq(cases.id, id), scope.cases()))
    .returning();
  return updated;
}

export async function deleteCaseById(
  scope: Scope,
  id: string,
  executor: Executor = db
) {
  await executor.delete(cases).where(and(eq(cases.id, id), scope.cases()));
}
