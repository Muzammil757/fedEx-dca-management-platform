import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { customers, type NewCustomer } from "@/lib/db/schema";
import type { Scope } from "./scope";
import type { Executor } from "./types";

export async function listCustomers(scope: Scope) {
  return db.query.customers.findMany({
    where: scope.customers(),
    orderBy: [desc(customers.createdAt)],
    with: {
      createdByUser: {
        columns: {
          id: true,
          name: true,
          email: true,
        },
      },
    },
  });
}

// The customer's cases are filtered by the same scope: a DCA user sees only
// the cases it may see, never other agencies' cases of the same customer.
export async function findCustomerWithCases(scope: Scope, id: string) {
  return db.query.customers.findFirst({
    where: and(eq(customers.id, id), scope.customers()),
    with: {
      cases: {
        where: scope.cases(),
        with: {
          dcaAgency: {
            columns: {
              id: true,
              agencyName: true,
            },
          },
        },
      },
      createdByUser: {
        columns: {
          id: true,
          name: true,
          email: true,
        },
      },
    },
  });
}

export async function findCustomerById(scope: Scope, id: string) {
  return db.query.customers.findFirst({
    where: and(eq(customers.id, id), scope.customers()),
  });
}

// New customers are created by the service for the caller's own enterprise.
export async function insertCustomer(
  values: NewCustomer,
  executor: Executor = db
) {
  const [created] = await executor.insert(customers).values(values).returning();
  return created;
}

// Customers the user may see whose email matches one of the given
// lower-case emails (CSV import matches customers by email).
export async function findCustomersByEmails(scope: Scope, lowerEmails: string[]) {
  if (lowerEmails.length === 0) return [];
  return db
    .select({ id: customers.id, email: customers.email })
    .from(customers)
    .where(and(scope.customers(), inArray(sql`lower(${customers.email})`, lowerEmails)));
}

export async function insertCustomers(values: NewCustomer[], executor: Executor = db) {
  if (values.length === 0) return [];
  return executor.insert(customers).values(values).returning({ id: customers.id });
}

export async function updateCustomerById(
  scope: Scope,
  id: string,
  values: Partial<NewCustomer>,
  executor: Executor = db
) {
  const [updated] = await executor
    .update(customers)
    .set(values)
    .where(and(eq(customers.id, id), scope.customers()))
    .returning();
  return updated;
}

export async function deleteCustomerById(
  scope: Scope,
  id: string,
  executor: Executor = db
) {
  await executor
    .delete(customers)
    .where(and(eq(customers.id, id), scope.customers()));
}
