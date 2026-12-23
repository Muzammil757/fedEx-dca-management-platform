import { and, asc, count, eq, gte, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { dcaPerformanceMetrics, type NewDcaPerformanceMetric } from "@/lib/db/schema";
import type { Scope } from "./scope";
import type { Executor } from "./types";

// Monthly agency snapshots (written by the daily job), oldest first.
export async function listPerformanceMetrics(
  scope: Scope,
  options: { since?: string; agencyId?: string } = {},
  executor: Executor = db
) {
  return executor
    .select()
    .from(dcaPerformanceMetrics)
    .where(
      and(
        scope.performanceMetrics(),
        ...(options.since ? [gte(dcaPerformanceMetrics.periodStart, options.since)] : []),
        ...(options.agencyId ? [eq(dcaPerformanceMetrics.dcaAgencyId, options.agencyId)] : [])
      )
    )
    .orderBy(asc(dcaPerformanceMetrics.periodStart), asc(dcaPerformanceMetrics.dcaAgencyId));
}

export async function countPerformanceMetrics(scope: Scope, executor: Executor = db) {
  const [row] = await executor
    .select({ n: count() })
    .from(dcaPerformanceMetrics)
    .where(scope.performanceMetrics());
  return row?.n ?? 0;
}

// One row per (agency, enterprise, month): insert, or replace the figures.
export async function upsertPerformanceMetrics(values: NewDcaPerformanceMetric[], executor: Executor) {
  if (values.length === 0) return 0;
  const excluded = (column: string) => sql.raw(`excluded."${column}"`);
  await executor
    .insert(dcaPerformanceMetrics)
    .values(values)
    .onConflictDoUpdate({
      target: [
        dcaPerformanceMetrics.dcaAgencyId,
        dcaPerformanceMetrics.enterpriseOrgId,
        dcaPerformanceMetrics.periodStart,
      ],
      set: {
        periodEnd: excluded("period_end"),
        totalCases: excluded("total_cases"),
        activeCases: excluded("active_cases"),
        recoveredCases: excluded("recovered_cases"),
        recoveryRate: excluded("recovery_rate"),
        slaCompliance: excluded("sla_compliance"),
        avgResolutionDays: excluded("avg_resolution_days"),
        totalRecovered: excluded("total_recovered"),
        rank: excluded("rank"),
        trend: excluded("trend"),
        escalationRate: excluded("escalation_rate"),
        medianFirstContactHours: excluded("median_first_contact_hours"),
        commissionCost: excluded("commission_cost"),
        weeklyTrend: excluded("weekly_trend"),
        updatedAt: excluded("updated_at"),
      },
    });
  return values.length;
}
