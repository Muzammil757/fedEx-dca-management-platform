import { desc } from "drizzle-orm";
import { db } from "@/lib/db";
import { importBatches, type NewImportBatch } from "@/lib/db/schema";
import type { Scope } from "./scope";
import type { Executor } from "./types";

export async function listImportBatches(scope: Scope, limit = 50) {
  return db.query.importBatches.findMany({
    where: scope.importBatches(),
    with: {
      createdByUser: { columns: { id: true, name: true, role: true } },
    },
    orderBy: [desc(importBatches.createdAt)],
    limit,
  });
}

// Written by the import service for the caller's own enterprise.
export async function insertImportBatch(values: NewImportBatch, executor: Executor = db) {
  const [created] = await executor.insert(importBatches).values(values).returning();
  return created;
}
