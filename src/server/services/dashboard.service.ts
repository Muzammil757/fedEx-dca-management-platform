// Dashboard figures, computed from the cases and agencies the caller may see.
// Work-in-progress figures (SLA, priority, ageing) count active cases only,
// so the closed history does not swamp them; totals, recovery and agency
// performance still use every case. `kpis`: the section 8 KPIs
// (docs/PLAN.md) and a 12-month trend, from the same scoped rows.
import type {
  Case,
  CasesByPriority,
  CasesByStatus,
  DashboardKpis,
  DashboardMetrics,
  DcaPerformanceData,
  SlaMetrics,
} from "@/lib/data/types";
import { lastMonths, mean } from "@/server/engine/metrics";
import { finishedAtOf, type SlaPolicyInput, type SlaPriority } from "@/server/engine/sla";
import { DAY_MS } from "@/server/engine/segments";
import { periodFigures, type SnapshotCase, type SnapshotInput } from "@/server/engine/snapshots";
import { fromCents, toCents } from "@/server/money";
import { listCases } from "@/server/repositories/cases.repository";
import { auditCoverageSince, listCaseEscalationsSince } from "@/server/repositories/dashboard.repository";
import { listPaymentsSince } from "@/server/repositories/daily-job.repository";
import { listAgencies } from "@/server/repositories/dca-agencies.repository";
import { scoped } from "@/server/repositories/scope";
import { db } from "@/lib/db";
import { isActiveStatus, isOpenStatus } from "@/lib/workflow/case-workflow";
import type { AuthUser } from "./auth.service";
import { toAgencyDto, toCaseDto } from "./mappers";
import { loadPolicyLookup, policyMap, slaInputOf, type PolicyLookup } from "./sla-context";

// SLA compliance, first contact and audit coverage look back this far.
export const KPI_WINDOW_DAYS = 30;
const TREND_MONTHS = 12;
export const trendStartOf = (now: Date) => lastMonths(now, TREND_MONTHS)[0]!.start;
const AGEING_BUCKETS = [
  { label: "0–30 days", max: 30 },
  { label: "31–60 days", max: 60 },
  { label: "61–90 days", max: 90 },
  { label: "91–180 days", max: 180 },
  { label: "Over 180 days", max: Infinity },
] as const;
const ESCALATED: readonly string[] = ["escalated", "legal_review"];
const round1 = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);
const pct = (part: number, whole: number) => (whole > 0 ? round1((part / whole) * 100) : null);

const CLOSED_STATUSES: readonly string[] = ["resolved", "closed", "written_off"];
const isResolved = (c: Case) => c.status === "resolved" || c.status === "closed";
const sum = (cases: Case[], field: "overdueAmount" | "paidAmount") =>
  cases.reduce((total, c) => total + parseFloat(c[field] || "0"), 0);
// Still owed on a case: overdue - paid, never below zero (in cents).
const outstandingCents = (c: Case) => Math.max(toCents(c.overdueAmount) - toCents(c.paidAmount), 0);
const sumOutstanding = (cases: Case[]) => Number(fromCents(cases.reduce((t, c) => t + outstandingCents(c), 0)));

export async function getDashboard(user: AuthUser, now = new Date()) {
  const trendStart = trendStartOf(now);
  const windowStart = new Date(now.getTime() - KPI_WINDOW_DAYS * DAY_MS);
  const [rows, coverage] = await Promise.all([
    loadKpiRows(user, trendStart),
    auditCoverageSince(scoped(user), windowStart),
  ]);
  const { caseRows, agencyRows, policies } = rows;
  const cases = caseRows.map((c) => toCaseDto(c, policies));
  const active = cases.filter((c) => isActiveStatus(c.status));
  const agencies = agencyRows.map(toAgencyDto);

  // ---------- section 8 KPIs ----------
  const input = kpiInput(rows);
  const untilNow = new Date(now.getTime() + 1);
  const everyCase = () => true;
  const inWindow = periodFigures(input, everyCase, windowStart, untilNow);
  const overYear = periodFigures(input, everyCase, trendStart, untilNow);
  const figures = {
    byAgency: new Map(
      agencyRows.map((a) => [a.id, periodFigures(input, (c) => c.dcaAgencyId === a.id, windowStart, untilNow)])
    ),
  };
  const ages = active.map((c) => Math.max(0, c.agingDays));
  const openEscalated = active.filter((c) => ESCALATED.includes(c.status)).length;
  const audited = coverage.payments.audited + coverage.contacts.audited + coverage.notes.audited;
  const writes = coverage.payments.total + coverage.contacts.total + coverage.notes.total;

  const kpis: DashboardKpis = {
    windowDays: KPI_WINDOW_DAYS,
    recoveryRate12m: overYear.recoveryRate,
    avgAgeingOpenDays: ages.length ? Math.round(mean(ages)!) : null,
    escalationRate: pct(openEscalated, active.length),
    slaCompliance: inWindow.slaCompliance,
    slaCasesDue: inWindow.slaCasesDue,
    medianFirstContactHours: inWindow.medianFirstContactHours,
    costOfCollection: agencyRows.map((a) => {
      const year = periodFigures(input, (c) => c.dcaAgencyId === a.id, trendStart, untilNow);
      return {
        agencyId: a.id,
        agencyName: a.agencyName,
        totalRecovered: Number(fromCents(year.totalRecoveredCents)),
        commissionCost: Number(fromCents(year.commissionCostCents)),
        costPercent: pct(year.commissionCostCents, year.totalRecoveredCents),
      };
    }),
    auditCoverage: { audited, total: writes, percent: pct(audited, writes) },
    ageingBuckets: AGEING_BUCKETS.map((bucket, i) => ({
      label: bucket.label,
      cases: ages.filter((d) => d <= bucket.max && (i === 0 || d > AGEING_BUCKETS[i - 1]!.max)).length,
    })),
    trend: lastMonths(now, TREND_MONTHS).map(({ start, end, key }) => {
      const m = periodFigures(input, everyCase, start, end);
      return {
        month: key,
        finishedCases: m.finishedCases,
        recoveryRate: m.recoveryRate,
        slaCompliance: m.slaCompliance,
        escalationRate: m.escalationRate,
        medianFirstContactHours: m.medianFirstContactHours,
        totalRecovered: Number(fromCents(m.totalRecoveredCents)),
      };
    }),
  };
  const finishedDays = new Map<string, number[]>();
  for (const c of input.cases) {
    const done = finishedAtOf(c);
    if (!done || !c.assignedAt) continue;
    finishedDays.set(c.dcaAgencyId, [
      ...(finishedDays.get(c.dcaAgencyId) ?? []),
      (done.getTime() - c.assignedAt.getTime()) / DAY_MS,
    ]);
  }

  const totalOverdue = sum(cases, "overdueAmount");
  const totalRecovered = sum(cases, "paidAmount");
  // Open work only (no closed history): what is still owed, and that
  // amount weighted by the engine's recovery probability (scored cases).
  const open = cases.filter((c) => isOpenStatus(c.status));
  const scoredOpen = open.filter((c) => c.recoveryProbability !== null);
  const expectedCents = scoredOpen.reduce(
    (t, c) => t + Math.round(outstandingCents(c) * Number(c.recoveryProbability)),
    0
  );
  const count = (predicate: (c: Case) => boolean) => cases.filter(predicate).length;
  const countActive = (predicate: (c: Case) => boolean) => active.filter(predicate).length;

  const dashboardMetrics: DashboardMetrics = {
    totalCases: cases.length,
    activeCases: count((c) => !CLOSED_STATUSES.includes(c.status)),
    resolvedCases: count(isResolved),
    unassignedCases: count((c) => c.status === "unassigned"),
    totalOverdue,
    totalRecovered,
    recoveryRate: totalOverdue > 0 ? round1((totalRecovered / totalOverdue) * 100)! : 0,
    openCases: open.length,
    outstandingOpen: sumOutstanding(open),
    expectedRecoveryOpen: Number(fromCents(expectedCents)),
    scoredOpenCases: scoredOpen.length,
    avgAgingDays:
      active.length > 0
        ? Math.round(active.reduce((total, c) => total + c.agingDays, 0) / active.length)
        : 0,
  };

  const breached = countActive((c) => c.slaStatus === "breached");
  const slaMetrics: SlaMetrics = {
    onTrack: countActive((c) => c.slaStatus === "on-track"),
    atRisk: countActive((c) => c.slaStatus === "at-risk"),
    breached,
    totalAlerts: countActive((c) => c.slaStatus !== "on-track"),
    breachRate: active.length > 0 ? round1((breached / active.length) * 100)! : 0,
    breachedOutstanding: sumOutstanding(active.filter((c) => c.slaStatus === "breached")),
  };

  const casesByStatus: CasesByStatus = {
    unassigned: count((c) => c.status === "unassigned"),
    allocated: count((c) => c.status === "allocated"),
    negotiating: count((c) => c.status === "negotiating"),
    payment_plan: count((c) => c.status === "payment_plan"),
    legal_review: count((c) => c.status === "legal_review"),
    resolved: count((c) => c.status === "resolved"),
    closed: count((c) => c.status === "closed"),
    written_off: count((c) => c.status === "written_off"),
  };

  const casesByPriority: CasesByPriority = {
    low: countActive((c) => c.priority === "low"),
    medium: countActive((c) => c.priority === "medium"),
    high: countActive((c) => c.priority === "high"),
    critical: countActive((c) => c.priority === "critical"),
  };

  const dcaPerformance: DcaPerformanceData[] = agencies
    .map((agency) => {
      const agencyCases = cases.filter((c) => c.dcaAgencyId === agency.id);
      const resolved = agencyCases.filter(isResolved);
      return {
        agency,
        totalCases: agencyCases.length,
        activeCases: agencyCases.filter((c) => !CLOSED_STATUSES.includes(c.status)).length,
        resolvedCases: resolved.length,
        recoveryRate: agencyCases.length > 0 ? round1((resolved.length / agencyCases.length) * 100)! : 0,
        // Days from allocation to finish, and SLA compliance over the KPI
        // window (met ÷ due), as on the scorecards.
        avgResolutionDays: Math.round(mean(finishedDays.get(agency.id) ?? []) ?? 0),
        slaCompliance: figures.byAgency.get(agency.id)?.slaCompliance ?? 0,
        totalRecovered: sum(agencyCases, "paidAmount"),
        rank: 0,
        trend: "stable" as const,
      };
    })
    .sort((a, b) => b.recoveryRate - a.recoveryRate)
    .map((p, i) => ({ ...p, rank: i + 1 }));

  return { dashboardMetrics, slaMetrics, casesByStatus, casesByPriority, dcaPerformance, kpis };
}

type KpiRows = {
  caseRows: Awaited<ReturnType<typeof listCases>>;
  agencyRows: Awaited<ReturnType<typeof listAgencies>>;
  paymentRows: Awaited<ReturnType<typeof listPaymentsSince>>;
  escalationRows: Awaited<ReturnType<typeof listCaseEscalationsSince>>;
  policies: PolicyLookup;
  fallbackEnterprise: string;
};

// The scoped rows behind the KPIs: every case, the agencies, and the
// payments and escalations of the trend window.
export async function loadKpiRows(user: AuthUser, since: Date) {
  const scope = scoped(user);
  const [caseRows, agencyRows, paymentRows, escalationRows] = await Promise.all([
    listCases(scope, { active: false }),
    listAgencies(scope),
    listPaymentsSince(scope, since, db),
    listCaseEscalationsSince(scope, since),
  ]);
  const policies = await loadPolicyLookup(scope, caseRows);
  return { caseRows, agencyRows, paymentRows, escalationRows, policies, fallbackEnterprise: user.orgId };
}

// The KPI engine's input from scoped rows (dashboard and scorecards).
export function kpiInput({ caseRows, agencyRows, paymentRows, escalationRows, policies, fallbackEnterprise }: KpiRows): SnapshotInput {
  const enterpriseIds = [...new Set(caseRows.map((c) => c.enterpriseOrgId))];
  return {
    cases: caseRows.flatMap((c): SnapshotCase[] =>
      c.dcaAgencyId
        ? [
            {
              ...slaInputOf(c),
              id: c.id,
              dcaAgencyId: c.dcaAgencyId,
              enterpriseOrgId: c.enterpriseOrgId,
              overdueCents: toCents(c.overdueAmount),
              paidCents: toCents(c.paidAmount),
            },
          ]
        : []
    ),
    payments: paymentRows.map((p) => ({ caseId: p.caseId, cents: toCents(p.amount), at: p.paymentDate })),
    escalations: escalationRows.flatMap((e) => (e.caseId && e.at ? [{ caseId: e.caseId, at: e.at }] : [])),
    agencies: agencyRows.map((a) => ({ id: a.id, commissionRate: Number(a.commissionRate ?? 0) })),
    policies: policyMap(policies, enterpriseIds[0] ?? fallbackEnterprise),
    policiesByEnterprise: new Map<string, Map<SlaPriority, SlaPolicyInput>>(
      enterpriseIds.map((id) => [id, policyMap(policies, id)])
    ),
  };
}
