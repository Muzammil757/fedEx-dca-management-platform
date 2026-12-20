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
  | "pause"
  | "resume";

export type EntityType =
  | "customer"
  | "case"
  | "dca_agency"
  | "user"
  | "payment"
  | "note";

export interface RecordActivityParams {
  user: Pick<AuthUser, "id" | "email" | "role">;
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
