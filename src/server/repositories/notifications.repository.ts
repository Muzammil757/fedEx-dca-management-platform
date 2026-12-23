import { and, count, desc, eq, inArray, isNull, lt, or } from "drizzle-orm";
import { db } from "@/lib/db";
import { cases, notifications, users, type NewNotification, type UserRole } from "@/lib/db/schema";
import type { Scope } from "./scope";
import type { Executor } from "./types";

// The caller's own notifications, newest first; `before` pages backwards.
export async function listNotifications(
  scope: Scope,
  options: { limit: number; unreadOnly: boolean; before?: Date }
) {
  const conditions = [scope.notifications()];
  if (options.unreadOnly) conditions.push(isNull(notifications.readAt));
  if (options.before) conditions.push(lt(notifications.createdAt, options.before));
  return db
    .select({
      id: notifications.id,
      type: notifications.type,
      caseId: notifications.caseId,
      caseNumber: cases.caseNumber,
      dcaAgencyId: notifications.dcaAgencyId,
      message: notifications.message,
      readAt: notifications.readAt,
      createdAt: notifications.createdAt,
    })
    .from(notifications)
    .leftJoin(cases, eq(cases.id, notifications.caseId))
    .where(and(...conditions))
    .orderBy(desc(notifications.createdAt), desc(notifications.id))
    .limit(options.limit);
}

export async function countUnreadNotifications(scope: Scope) {
  const [row] = await db
    .select({ unread: count() })
    .from(notifications)
    .where(and(scope.notifications(), isNull(notifications.readAt)));
  return row?.unread ?? 0;
}

// Marks one (or, without id, every) unread notification of the caller as
// read. Returns the ids changed.
export async function markNotificationsRead(scope: Scope, at: Date, id?: string) {
  const rows = await db
    .update(notifications)
    .set({ readAt: at })
    .where(
      and(scope.notifications(), isNull(notifications.readAt), ...(id ? [eq(notifications.id, id)] : []))
    )
    .returning({ id: notifications.id });
  return rows.map((r) => r.id);
}

export async function findNotification(scope: Scope, id: string) {
  const [row] = await db
    .select({ id: notifications.id, readAt: notifications.readAt })
    .from(notifications)
    .where(and(eq(notifications.id, id), scope.notifications()));
  return row;
}

// Inserted by the services for recipients they resolved; with a dedupe
// key, a notification the user already has is not inserted again.
export async function insertNotifications(values: NewNotification[], executor: Executor) {
  if (values.length === 0) return [];
  return executor
    .insert(notifications)
    .values(values)
    .onConflictDoNothing({ target: [notifications.userId, notifications.dedupeKey] })
    .returning({ id: notifications.id });
}

// Active users of the scope's own organization with one of the roles: an
// enterprise's admins (enterpriseScope) or an agency's managers
// (agencyScope). Optional ids add specific users (e.g. the assigned agent),
// still within the scope's org.
export async function listRecipients(
  scope: Scope,
  roles: readonly UserRole[],
  executor: Executor,
  userIds: readonly string[] = []
) {
  const byRole = roles.length ? inArray(users.role, [...roles]) : undefined;
  const byId = userIds.length ? inArray(users.id, [...userIds]) : undefined;
  const which = byRole && byId ? or(byRole, byId) : (byRole ?? byId);
  if (!which) return [];
  return executor
    .select({ id: users.id, role: users.role })
    .from(users)
    .where(and(scope.orgUsers(), eq(users.isActive, true), which));
}
