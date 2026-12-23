import { and, asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { automationRules, type NewAutomationRule } from "@/lib/db/schema";
import type { Scope } from "./scope";
import type { Executor } from "./types";

export async function listAutomationRules(
  scope: Scope,
  executor: Executor = db,
  options: { activeOnly?: boolean } = {}
) {
  return executor
    .select()
    .from(automationRules)
    .where(and(scope.automationRules(), ...(options.activeOnly ? [eq(automationRules.active, true)] : [])))
    .orderBy(asc(automationRules.createdAt), asc(automationRules.id));
}

export async function findAutomationRule(scope: Scope, id: string, executor: Executor = db) {
  const [row] = await executor
    .select()
    .from(automationRules)
    .where(and(eq(automationRules.id, id), scope.automationRules()));
  return row;
}

// New rules are created by the service for the admin's own enterprise.
export async function insertAutomationRule(values: NewAutomationRule, executor: Executor = db) {
  const [row] = await executor.insert(automationRules).values(values).returning();
  return row;
}

export async function updateAutomationRule(
  scope: Scope,
  id: string,
  values: Partial<NewAutomationRule>,
  executor: Executor = db
) {
  const [row] = await executor
    .update(automationRules)
    .set(values)
    .where(and(eq(automationRules.id, id), scope.automationRules()))
    .returning();
  return row;
}

export async function deleteAutomationRule(scope: Scope, id: string, executor: Executor = db) {
  await executor
    .delete(automationRules)
    .where(and(eq(automationRules.id, id), scope.automationRules()));
}
