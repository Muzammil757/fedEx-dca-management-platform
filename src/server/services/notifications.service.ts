// In-app notifications (docs/PLAN.md section 2, stand-out 5): the bell.
// Created by the service whose action caused them, inside that action's
// transaction (its audit row covers them); a user reads only its own.
// Marking as read records no audit row (CLAUDE.md: a user's own inbox
// state).
import { and, eq } from "drizzle-orm";
import { dcaAgencies, type NotificationType, type UserRole } from "@/lib/db/schema";
import type { NotifyRole } from "@/lib/automation/rules";
import { notFound } from "@/server/errors";
import {
  countUnreadNotifications,
  findNotification,
  insertNotifications,
  listNotifications,
  listRecipients,
  markNotificationsRead,
} from "@/server/repositories/notifications.repository";
import { agencyScope, enterpriseScope, scoped } from "@/server/repositories/scope";
import type { Executor } from "@/server/repositories/types";
import type { ListNotificationsQuery } from "@/server/validation/notifications";
import type { AuthUser } from "./auth.service";

export type NotifyInput = {
  enterpriseOrgId: string;
  roles: readonly NotifyRole[];
  type: NotificationType;
  message: string;
  // The case it is about: its agency's managers and its assigned agent.
  caseRef?: { id: string; dcaAgencyId: string | null; assignedAgentId: string | null };
  // The agency it is about, when there is no case.
  agencyId?: string;
  // Per recipient: a notification with the same key is sent only once.
  dedupeKey?: string;
  // Never notify the user who caused it.
  excludeUserId?: string;
};

// Recipients by role, each within its own organization's scope: the
// enterprise's admins, the agency's managers, the case's assigned agent.
async function recipientsFor(input: NotifyInput, executor: Executor): Promise<string[]> {
  const ids = new Set<string>();
  if (input.roles.includes("enterprise_admin")) {
    const admins = await listRecipients(enterpriseScope(input.enterpriseOrgId), ["enterprise_admin"], executor);
    admins.forEach((u) => ids.add(u.id));
  }
  const agencyId = input.caseRef?.dcaAgencyId ?? input.agencyId ?? null;
  const wantsManager = input.roles.includes("dca_manager");
  const agentId = input.roles.includes("assigned_agent") ? (input.caseRef?.assignedAgentId ?? null) : null;
  if (agencyId && (wantsManager || agentId)) {
    // Agencies serve every enterprise: the enterprise's scope finds it.
    const [agency] = await executor
      .select({ id: dcaAgencies.id, orgId: dcaAgencies.orgId })
      .from(dcaAgencies)
      .where(and(eq(dcaAgencies.id, agencyId), enterpriseScope(input.enterpriseOrgId).agencies()));
    if (agency) {
      const roles: UserRole[] = wantsManager ? ["dca_manager"] : [];
      const users = await listRecipients(agencyScope(agency), roles, executor, agentId ? [agentId] : []);
      users.forEach((u) => ids.add(u.id));
    }
  }
  if (input.excludeUserId) ids.delete(input.excludeUserId);
  return [...ids];
}

// Returns how many notifications were created.
export async function notify(input: NotifyInput, executor: Executor): Promise<number> {
  const userIds = await recipientsFor(input, executor);
  const inserted = await insertNotifications(
    userIds.map((userId) => ({
      userId,
      enterpriseOrgId: input.enterpriseOrgId,
      type: input.type,
      caseId: input.caseRef?.id ?? null,
      dcaAgencyId: input.caseRef?.dcaAgencyId ?? input.agencyId ?? null,
      message: input.message,
      dedupeKey: input.dedupeKey ?? null,
    })),
    executor
  );
  return inserted.length;
}

// ============================================
// THE BELL (GET /api/notifications, POST .../:id/read, POST .../read-all)
// ============================================
export async function listMyNotifications(user: AuthUser, query: ListNotificationsQuery) {
  const scope = scoped(user);
  const [rows, unread] = await Promise.all([
    listNotifications(scope, { limit: query.limit, unreadOnly: query.unread, before: query.before }),
    countUnreadNotifications(scope),
  ]);
  return {
    unread,
    notifications: rows.map((n) => ({
      ...n,
      readAt: n.readAt?.toISOString() ?? null,
      createdAt: (n.createdAt ?? new Date()).toISOString(),
    })),
  };
}

export async function markNotificationRead(user: AuthUser, id: string) {
  const scope = scoped(user);
  const found = await findNotification(scope, id);
  if (!found) throw notFound("Notification not found");
  await markNotificationsRead(scope, new Date(), id);
  return { unread: await countUnreadNotifications(scope) };
}

export async function markAllNotificationsRead(user: AuthUser) {
  const scope = scoped(user);
  const changed = await markNotificationsRead(scope, new Date());
  return { marked: changed.length, unread: await countUnreadNotifications(scope) };
}
