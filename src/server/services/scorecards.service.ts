// DCA scorecards (docs/PLAN.md, Phases 5 and 6): per agency, the live
// figures over the KPI window and the last 12 months, against its target
// and capacity, and its monthly snapshots from dca_performance_metrics.
// Admin: every agency of the enterprise; DCA manager: its own agency.
import { periodFigures } from "@/server/engine/snapshots";
import { DAY_MS } from "@/server/engine/segments";
import { notFound } from "@/server/errors";
import { fromCents } from "@/server/money";
import { listPerformanceMetrics } from "@/server/repositories/performance-metrics.repository";
import { scoped } from "@/server/repositories/scope";
import { isOpenStatus, type CaseStatus } from "@/lib/workflow/case-workflow";
import type { AuthUser } from "./auth.service";
import { KPI_WINDOW_DAYS, kpiInput, loadKpiRows, trendStartOf } from "./dashboard.service";

const num = (v: string | null) => (v === null ? null : Number(v));
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);

export async function listScorecards(user: AuthUser, now = new Date()) {
  const trendStart = trendStartOf(now);
  const windowStart = new Date(now.getTime() - KPI_WINDOW_DAYS * DAY_MS);
  const untilNow = new Date(now.getTime() + 1);
  const [rows, snapshots] = await Promise.all([
    loadKpiRows(user, trendStart),
    listPerformanceMetrics(scoped(user), { since: trendStart.toISOString().slice(0, 10) }),
  ]);
  const input = kpiInput(rows);

  return rows.agencyRows.map((a) => {
    const mine = (c: { dcaAgencyId: string }) => c.dcaAgencyId === a.id;
    const recent = periodFigures(input, mine, windowStart, untilNow);
    const year = periodFigures(input, mine, trendStart, untilNow);
    const openCases = rows.caseRows.filter((c) => c.dcaAgencyId === a.id && isOpenStatus(c.status as CaseStatus)).length;
    const target = num(a.performanceTarget);
    return {
      agency: {
        id: a.id,
        name: a.agencyName,
        status: a.status,
        performanceTarget: target,
        maxActiveCases: a.maxActiveCases,
        commissionRate: num(a.commissionRate),
      },
      openCases,
      capacityUsed: pct(openCases, a.maxActiveCases),
      windowDays: KPI_WINDOW_DAYS,
      recent: {
        finishedCases: recent.finishedCases,
        recoveryRate: recent.recoveryRate,
        slaCompliance: recent.slaCompliance,
        slaCasesDue: recent.slaCasesDue,
        escalationRate: recent.escalationRate,
        medianFirstContactHours: recent.medianFirstContactHours,
      },
      lastYear: {
        finishedCases: year.finishedCases,
        recoveryRate: year.recoveryRate,
        avgResolutionDays: year.avgResolutionDays,
        totalRecovered: Number(fromCents(year.totalRecoveredCents)),
        commissionCost: Number(fromCents(year.commissionCostCents)),
        costPercent: pct(year.commissionCostCents, year.totalRecoveredCents),
      },
      // Recovery over the last 12 months against the agency's target.
      targetMet: target === null || year.recoveryRate === null ? null : year.recoveryRate >= target,
      months: snapshots
        .filter((s) => s.dcaAgencyId === a.id)
        .map((s) => ({
          enterpriseOrgId: s.enterpriseOrgId,
          periodStart: s.periodStart,
          totalCases: s.totalCases,
          recoveredCases: s.recoveredCases,
          recoveryRate: num(s.recoveryRate),
          slaCompliance: num(s.slaCompliance),
          avgResolutionDays: s.avgResolutionDays,
          totalRecovered: num(s.totalRecovered),
          commissionCost: num(s.commissionCost),
          escalationRate: num(s.escalationRate),
          medianFirstContactHours: num(s.medianFirstContactHours),
          rank: s.rank,
          trend: s.trend,
        })),
    };
  });
}

export type Scorecard = Awaited<ReturnType<typeof listScorecards>>[number];

export async function getScorecard(user: AuthUser, agencyId: string) {
  const card = (await listScorecards(user)).find((c) => c.agency.id === agencyId);
  if (!card) throw notFound("DCA agency not found");
  return card;
}
