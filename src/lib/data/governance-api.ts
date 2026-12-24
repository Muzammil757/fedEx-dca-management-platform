// Client calls for the v0.7.0 endpoints: notifications, SLA policies,
// alerts and extensions, the SLA job, automation rules, scorecards,
// prediction accuracy and the audit log. Same { ok, data } results as
// case-api.ts. Types come from the services (type-only imports).
import type { DashboardKpis } from "@/lib/data/types";
import type { Action, Condition } from "@/lib/automation/rules";
import type { getPredictionAccuracy } from "@/server/services/accuracy.service";
import type { listMyNotifications } from "@/server/services/notifications.service";
import type { listRules, toRuleDto } from "@/server/services/automation-rules.service";
import type { listScorecards } from "@/server/services/scorecards.service";
import type { listAlerts, toPolicyDto } from "@/server/services/sla.service";
import type { DailyRunSummary } from "@/server/services/daily-job.service";
import type { RecomputeSummary } from "@/server/services/scoring.service";
import type { toApiKeyDto } from "@/server/services/api-keys.service";
import type { resetDemoData } from "@/server/services/demo-reset.service";
import { call, json, type CaseDetail } from "./case-api";

export type { DashboardKpis, DailyRunSummary, RecomputeSummary };
export type NotificationList = Awaited<ReturnType<typeof listMyNotifications>>;
export type NotificationItem = NotificationList["notifications"][number];
export type SlaPolicyDto = ReturnType<typeof toPolicyDto>;
export type SlaAlertDto = Awaited<ReturnType<typeof listAlerts>>[number];
export type RuleDto = ReturnType<typeof toRuleDto>;
export type ApiKeyDto = ReturnType<typeof toApiKeyDto>;
export type DemoResetResult = Awaited<ReturnType<typeof resetDemoData>>;
export type RuleList = Awaited<ReturnType<typeof listRules>>;
export type Scorecard = Awaited<ReturnType<typeof listScorecards>>[number];
export type PredictionAccuracy = Awaited<ReturnType<typeof getPredictionAccuracy>>;
export type PolicyBody = Pick<
  SlaPolicyDto,
  "firstContactHours" | "resolveHours" | "atRiskPercent" | "alertAtRisk" | "escalateOnBreach" | "notifyRoles"
>;
export type RuleBody = {
  name: string;
  description?: string | null;
  subject: "case" | "agency";
  active: boolean;
  conditions: Condition[];
  actions: Action[];
};

export type AuditFilters = {
  userId?: string;
  entityType?: string;
  entityId?: string;
  action?: string;
  startDate?: string;
  endDate?: string;
};

export type AuditRow = {
  id: string;
  userId: string | null;
  userEmail: string | null;
  userRole: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  entityName: string | null;
  description: string | null;
  oldValues: Record<string, unknown> | null;
  newValues: Record<string, unknown> | null;
  createdAt: string;
};

const query = (params: Record<string, string | number | boolean | undefined>) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") q.set(k, String(v));
  const s = q.toString();
  return s ? `?${s}` : "";
};

export const governanceApi = {
  notifications: () => call<NotificationList>("/api/notifications"),
  readNotification: (id: string) => call<{ unread: number }>(`/api/notifications/${id}/read`, { method: "POST" }),
  readAllNotifications: () => call<{ marked: number; unread: number }>("/api/notifications/read-all", { method: "POST" }),

  slaPolicies: () => call<{ policies: SlaPolicyDto[] }>("/api/sla-policies"),
  updateSlaPolicy: (priority: string, body: PolicyBody) =>
    call<{ policy: SlaPolicyDto }>(`/api/sla-policies/${priority}`, json("PUT", body)),
  slaAlerts: (params: { unread?: boolean; limit?: number; caseId?: string } = {}) =>
    call<{ alerts: SlaAlertDto[] }>(`/api/sla-alerts${query(params)}`),
  readSlaAlert: (id: string) => call<unknown>(`/api/sla-alerts/${id}/read`, { method: "POST" }),
  extendSla: (caseId: string, hours: number, reason: string) =>
    call<{ case: CaseDetail }>(`/api/cases/${caseId}/sla-extension`, json("POST", { hours, reason })),
  runSlaJob: () => call<{ summary: DailyRunSummary }>("/api/sla/run", { method: "POST" }),

  rules: () => call<RuleList>("/api/automation-rules"),
  createRule: (body: RuleBody) => call<{ rule: RuleDto }>("/api/automation-rules", json("POST", body)),
  updateRule: (id: string, body: Partial<Omit<RuleBody, "subject">>) =>
    call<{ rule: RuleDto }>(`/api/automation-rules/${id}`, json("PATCH", body)),
  deleteRule: (id: string) => call<unknown>(`/api/automation-rules/${id}`, { method: "DELETE" }),

  scorecards: () => call<{ scorecards: Scorecard[] }>("/api/dca-agencies/scorecards"),
  updateAgency: (id: string, body: { status?: "active" | "paused" | "flagged" | "terminated"; performanceTarget?: number; maxActiveCases?: number; notes?: string }) =>
    call<unknown>(`/api/dca-agencies/${id}`, json("PATCH", body)),
  accuracy: () => call<{ accuracy: PredictionAccuracy }>("/api/engine/accuracy"),
  // Existing v0.5 endpoint: rescore every open case (admin).
  recomputeEngine: () => call<{ summary: RecomputeSummary }>("/api/engine/recompute", json("POST", {})),

  apiKeys: () => call<{ apiKeys: ApiKeyDto[] }>("/api/api-keys"),
  createApiKey: (name: string) => call<{ key: string; apiKey: ApiKeyDto }>("/api/api-keys", json("POST", { name })),
  revokeApiKey: (id: string) => call<{ apiKey: ApiKeyDto }>(`/api/api-keys/${id}`, { method: "DELETE" }),
  resetDemoData: () => call<{ result: DemoResetResult }>("/api/demo/reset", { method: "POST" }),

  auditLogs: (filters: AuditFilters & { limit?: number; offset?: number }) =>
    call<{ logs: AuditRow[]; total: number; limit: number; offset: number }>(`/api/activity-logs${query(filters)}`),
  auditExportUrl: (filters: AuditFilters) => `/api/activity-logs/export${query(filters)}`,
};
