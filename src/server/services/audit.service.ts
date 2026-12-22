import { db } from "@/lib/db";
import { insertActivityLog } from "@/server/repositories/activity-logs.repository";
import type { Executor } from "@/server/repositories/types";
import type { AuthUser } from "./auth.service";

// ============================================
// TYPES
// ============================================
export type ActivityAction =
  | "create"
  | "update"
  | "delete"
  | "assign"
  | "unassign"
  | "login"
  | "logout"
  | "view"
  | "export"
  | "payment"
  | "status_change"
  | "escalate"
  | "resolve"
  | "write_off"
  | "close"
  | "reopen"
  | "assign_agent"
  | "contact"
  | "import"
  | "pause"
  | "resume"
  // Engine (Phase 4): an auto-allocation that found no eligible agency, a
  // batch allocation's summary row, and a full recompute.
  | "allocation_skipped"
  | "batch_allocate"
  | "recompute";

export type EntityType =
  | "customer"
  | "case"
  | "dca_agency"
  | "user"
  | "payment"
  | "note"
  | "contact_attempt"
  | "import_batch"
  | "allocation_batch"
  | "engine";

export interface RecordActivityParams {
  user: Pick<AuthUser, "id" | "email" | "role" | "orgId" | "orgType">;
  // The enterprise that owns the data. Defaults to the actor's org for
  // enterprise users and to null for DCA users; pass it for DCA writes to
  // enterprise data (e.g. the case's enterpriseOrgId).
  enterpriseOrgId?: string | null;
  action: ActivityAction;
  entityType: EntityType;
  entityId?: string;
  entityName?: string;
  description?: string;
  oldValues?: Record<string, unknown>;
  newValues?: Record<string, unknown>;
  ipAddress?: string;
  userAgent?: string;
}

// ============================================
// RECORD ACTIVITY
// Pass the open transaction so the audit row commits with the change.
// ============================================
export async function recordActivity(
  params: RecordActivityParams,
  executor: Executor = db
): Promise<void> {
  await insertActivityLog(
    {
      userId: params.user.id,
      orgId: params.user.orgId,
      enterpriseOrgId:
        params.enterpriseOrgId !== undefined
          ? params.enterpriseOrgId
          : params.user.orgType === "enterprise"
            ? params.user.orgId
            : null,
      userEmail: params.user.email,
      userRole: params.user.role,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId,
      entityName: params.entityName,
      description: params.description,
      oldValues: params.oldValues,
      newValues: params.newValues,
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
    },
    executor
  );
}

// ============================================
// RECORD SYSTEM ACTIVITY: a write with no signed-in user (npm run
// engine:recompute). The row belongs to the enterprise whose data changed.
// ============================================
export async function recordSystemActivity(
  params: Omit<RecordActivityParams, "user" | "enterpriseOrgId"> & {
    enterpriseOrgId: string;
    actorLabel: string;
  },
  executor: Executor = db
): Promise<void> {
  await insertActivityLog(
    {
      userId: null,
      orgId: params.enterpriseOrgId,
      enterpriseOrgId: params.enterpriseOrgId,
      userEmail: params.actorLabel,
      userRole: "system",
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId,
      entityName: params.entityName,
      description: params.description,
      oldValues: params.oldValues,
      newValues: params.newValues,
    },
    executor
  );
}
