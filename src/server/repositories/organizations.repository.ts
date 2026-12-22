import { count, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  organizations,
  users,
  type NewOrganization,
} from "@/lib/db/schema";
import type { Executor } from "./types";

export async function insertOrganization(
  values: NewOrganization,
  executor: Executor = db
) {
  const [created] = await executor
    .insert(organizations)
    .values(values)
    .returning();
  return created;
}

export async function renameOrganization(
  id: string,
  name: string,
  executor: Executor = db
) {
  await executor
    .update(organizations)
    .set({ name, updatedAt: new Date() })
    .where(eq(organizations.id, id));
}

// Enterprise tenants, for jobs that run once per enterprise.
export async function listEnterpriseOrgIds(executor: Executor = db) {
  const rows = await executor
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.type, "enterprise"));
  return rows.map((row) => row.id);
}

// Deletes the organization only when no user belongs to it.
export async function deleteOrganizationIfEmpty(
  id: string,
  executor: Executor = db
) {
  const [{ members }] = await executor
    .select({ members: count() })
    .from(users)
    .where(eq(users.orgId, id));
  if (members === 0) {
    await executor.delete(organizations).where(eq(organizations.id, id));
  }
}
