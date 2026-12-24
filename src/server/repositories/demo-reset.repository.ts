// Writes for "Reset demo data" (demo-reset.service.ts), all inside its
// transaction. Tenant rows are deleted through the admin's scope; the demo
// DCA organizations' own rows (their users, logins and notifications) are
// matched by the org and user ids the service resolved from the seed.
import { and, asc, eq, inArray, isNotNull, isNull, ne, notInArray, or, sql } from "drizzle-orm";
import {
  activityLogs,
  apiKeys,
  authSessions,
  automationRules,
  cases,
  completedCasesArchive,
  customers,
  dcaAgencies,
  importBatches,
  notifications,
  organizations,
  slaPolicies,
  users,
  type NewAutomationRule,
  type NewDcaAgency,
  type NewSlaPolicy,
} from "@/lib/db/schema";
import type { Scope } from "./scope";
import type { Tx } from "./types";

export async function lockDemoReset(enterpriseOrgId: string, tx: Tx) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"demo-reset:" + enterpriseOrgId}))`);
}

export async function findOrgByName(name: string, tx: Tx) {
  const [row] = await tx.select().from(organizations).where(eq(organizations.name, name));
  return row;
}

export async function findUserWithOrgByEmail(email: string, tx: Tx) {
  const [row] = await tx.select().from(users).where(eq(users.email, email.toLowerCase()));
  return row;
}

export async function listUsersOfOrgs(orgIds: string[], tx: Tx) {
  return tx.select().from(users).where(inArray(users.orgId, orgIds)).orderBy(asc(users.createdAt));
}

// Cases first: notes, payments, contacts, alerts, allocation decisions and
// case notifications go with them (on delete cascade).
export async function deleteEnterpriseData(scope: Scope, tx: Tx) {
  const deleted = await tx.delete(cases).where(scope.cases()).returning({ id: cases.id });
  const deletedCustomers = await tx.delete(customers).where(scope.customers()).returning({ id: customers.id });
  await tx.delete(completedCasesArchive).where(scope.archive());
  await tx.delete(importBatches).where(scope.importBatches());
  return { cases: deleted.length, customers: deletedCustomers.length };
}

export async function deleteNotifications(enterpriseOrgId: string, userIds: string[], tx: Tx) {
  await tx
    .delete(notifications)
    .where(or(eq(notifications.enterpriseOrgId, enterpriseOrgId), inArray(notifications.userId, userIds)));
}

// The enterprise's audit rows and the demo DCA orgs' own (their logins).
export async function deleteActivityLogs(scope: Scope, dcaOrgIds: string[], tx: Tx) {
  const result = await tx
    .delete(activityLogs)
    .where(or(scope.activityLogs(), inArray(activityLogs.orgId, dcaOrgIds)))
    .returning({ id: activityLogs.id });
  return result.length;
}

// Revoked keys go with the audit log that mentions them; active keys stay.
export async function deleteRevokedApiKeys(scope: Scope, tx: Tx) {
  await tx.delete(apiKeys).where(and(scope.apiKeys(), isNotNull(apiKeys.revokedAt)));
}

// The scheduled reset of the public demo removes every key.
export async function deleteAllApiKeys(scope: Scope, tx: Tx) {
  await tx.delete(apiKeys).where(scope.apiKeys());
}

// Seeded names back on the seeded DCA organizations and their agencies.
// Organization names are unique, and agencies may have swapped names, so
// every organization first gets a placeholder, then its seeded name.
export async function restoreDcaNames(orgs: { orgId: string; name: string }[], tx: Tx) {
  for (const { orgId } of orgs) {
    await tx.update(organizations).set({ name: `reset:${orgId}` }).where(eq(organizations.id, orgId));
  }
  for (const { orgId, name } of orgs) {
    await tx.update(organizations).set({ name, updatedAt: new Date() }).where(eq(organizations.id, orgId));
    await tx.update(dcaAgencies).set({ agencyName: name }).where(eq(dcaAgencies.orgId, orgId));
  }
}

export async function upsertSlaPolicies(values: NewSlaPolicy[], tx: Tx) {
  for (const v of values) {
    await tx
      .insert(slaPolicies)
      .values(v)
      .onConflictDoUpdate({
        target: [slaPolicies.enterpriseOrgId, slaPolicies.priority],
        set: { ...v, updatedBy: null, updatedAt: new Date() },
      });
  }
}

// Rules added in the app go; the seeded ones are restored as seeded.
export async function restoreSeededRules(scope: Scope, values: NewAutomationRule[], tx: Tx) {
  await tx.delete(automationRules).where(and(scope.automationRules(), isNull(automationRules.seedKey)));
  for (const v of values) {
    await tx
      .insert(automationRules)
      .values(v)
      .onConflictDoUpdate({
        target: [automationRules.enterpriseOrgId, automationRules.seedKey],
        set: {
          name: v.name,
          description: v.description,
          subject: v.subject,
          conditions: v.conditions,
          actions: v.actions,
          active: true,
          lastRunAt: null,
          lastRunSummary: null,
          updatedBy: null,
          updatedAt: new Date(),
        },
      });
  }
}

export async function restoreAgency(orgId: string, values: Partial<NewDcaAgency>, tx: Tx) {
  await tx.update(dcaAgencies).set({ ...values, updatedAt: new Date() }).where(eq(dcaAgencies.orgId, orgId));
}

// Agencies added in the app, with their DCA organizations when no user
// belongs to them. Their snapshots go with them (on delete cascade).
export async function deleteOtherAgencies(scope: Scope, seededOrgIds: string[], tx: Tx) {
  const others = await tx
    .delete(dcaAgencies)
    .where(and(scope.agencies(), notInArray(dcaAgencies.orgId, seededOrgIds)))
    .returning({ orgId: dcaAgencies.orgId });
  for (const { orgId } of others) {
    const [member] = await tx.select({ id: users.id }).from(users).where(eq(users.orgId, orgId)).limit(1);
    if (!member) await tx.delete(organizations).where(eq(organizations.id, orgId));
  }
  return others.length;
}

export async function setPasswords(userIds: string[], passwordHash: string, tx: Tx) {
  if (userIds.length === 0) return;
  await tx
    .update(users)
    .set({ passwordHash, isActive: true, updatedAt: new Date() })
    .where(inArray(users.id, userIds));
}

// Everyone but the admin who ran the reset (if any) signs in again.
export async function deleteSessionsExcept(userIds: string[], keepUserId: string | null, tx: Tx) {
  await tx
    .delete(authSessions)
    .where(
      keepUserId
        ? and(inArray(authSessions.userId, userIds), ne(authSessions.userId, keepUserId))
        : inArray(authSessions.userId, userIds)
    );
}
