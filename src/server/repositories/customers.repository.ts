import { desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { customers, type NewCustomer } from "@/lib/db/schema";
import type { Executor } from "./types";

export async function listCustomers() {
  return db.query.customers.findMany({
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

export async function findCustomerWithCases(id: string) {
  return db.query.customers.findFirst({
    where: eq(customers.id, id),
    with: {
      cases: {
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

export async function findCustomerById(id: string) {
  return db.query.customers.findFirst({
    where: eq(customers.id, id),
  });
}

export async function insertCustomer(
  values: NewCustomer,
  executor: Executor = db
) {
  const [created] = await executor.insert(customers).values(values).returning();
  return created;
}

export async function updateCustomerById(
  id: string,
  values: Partial<NewCustomer>,
  executor: Executor = db
) {
  const [updated] = await executor
    .update(customers)
    .set(values)
    .where(eq(customers.id, id))
    .returning();
  return updated;
}

export async function deleteCustomerById(id: string, executor: Executor = db) {
  await executor.delete(customers).where(eq(customers.id, id));
}
