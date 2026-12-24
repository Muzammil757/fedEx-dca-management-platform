import { and, desc, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { apiKeys, type NewApiKey } from "@/lib/db/schema";
import type { Scope } from "./scope";
import type { Executor, Tx } from "./types";

export async function listApiKeys(scope: Scope) {
  return db.query.apiKeys.findMany({
    where: scope.apiKeys(),
    with: { createdByUser: { columns: { id: true, name: true, role: true } } },
    orderBy: [desc(apiKeys.createdAt)],
  });
}

export async function countActiveApiKeys(scope: Scope, tx: Tx) {
  const rows = await tx
    .select({ id: apiKeys.id })
    .from(apiKeys)
    .where(and(scope.apiKeys(), isNull(apiKeys.revokedAt)));
  return rows.length;
}

// Written by the service for the caller's own enterprise.
export async function insertApiKey(values: NewApiKey, executor: Executor = db) {
  const [created] = await executor.insert(apiKeys).values(values).returning();
  return created;
}

export async function findApiKeyForUpdate(scope: Scope, id: string, tx: Tx) {
  const [row] = await tx
    .select()
    .from(apiKeys)
    .where(and(eq(apiKeys.id, id), scope.apiKeys()))
    .for("update");
  return row;
}

export async function revokeApiKeyById(scope: Scope, id: string, revokedBy: string, tx: Tx) {
  const [row] = await tx
    .update(apiKeys)
    .set({ revokedAt: new Date(), revokedBy })
    .where(and(eq(apiKeys.id, id), scope.apiKeys()))
    .returning();
  return row;
}

// The ingestion API's sign-in: the key's hash is what finds the tenant, so
// this lookup cannot be scoped by a user (as with session tokens). It
// returns an unrevoked key with the admin it acts for.
export async function findActiveApiKeyByHash(keyHash: string) {
  return db.query.apiKeys.findFirst({
    where: and(eq(apiKeys.keyHash, keyHash), isNull(apiKeys.revokedAt)),
    with: { createdByUser: { with: { org: { with: { dcaAgency: true } } } } },
  });
}

export async function touchApiKey(scope: Scope, id: string, at: Date) {
  await db
    .update(apiKeys)
    .set({ lastUsedAt: at })
    .where(and(eq(apiKeys.id, id), scope.apiKeys()));
}
