// Dashboard figures, computed from the cases and agencies the caller may see.
// Work-in-progress figures (SLA, priority, ageing) count active cases only,
// so the closed history does not swamp them; totals, recovery and agency
// performance still use every case.
import type {
  Case,
  CasesByPriority,
  CasesByStatus,
  DashboardMetrics,
  DcaPerformanceData,
  SlaMetrics,
} from "@/lib/data/types";
import { listCases } from "@/server/repositories/cases.repository";
import { listAgencies } from "@/server/repositories/dca-agencies.repository";
import { scoped } from "@/server/repositories/scope";
import { isActiveStatus } from "@/lib/workflow/case-workflow";
import type { AuthUser } from "./auth.service";
import { toAgencyDto, toCaseDto } from "./mappers";
import { loadPolicyLookup } from "./sla-context";

const CLOSED_STATUSES: readonly string[] = ["resolved", "closed", "written_off"];
const isResolved = (c: Case) => c.status === "resolved" || c.status === "closed";
const sum = (cases: Case[], field: "overdueAmount" | "paidAmount") =>
  cases.reduce((total, c) => total + parseFloat(c[field] || "0"), 0);

export async function getDashboard(user: AuthUser) {
  const scope = scoped(user);
  const [caseRows, agencyRows] = await Promise.all([
    listCases(scope, { active: false }),
    listAgencies(scope),
  ]);
  const policies = await loadPolicyLookup(scope, caseRows);
  const cases = caseRows.map((c) => toCaseDto(c, policies));
  const active = cases.filter((c) => isActiveStatus(c.status));
  const agencies = agencyRows.map(toAgencyDto);

  const totalOverdue = sum(cases, "overdueAmount");
  const totalRecovered = sum(cases, "paidAmount");
  const count = (predicate: (c: Case) => boolean) => cases.filter(predicate).length;
  const countActive = (predicate: (c: Case) => boolean) => active.filter(predicate).length;

  const dashboardMetrics: DashboardMetrics = {
    totalCases: cases.length,
    activeCases: count((c) => !CLOSED_STATUSES.includes(c.status)),
    resolvedCases: count(isResolved),
    unassignedCases: count((c) => c.status === "unassigned"),
    totalOverdue,
    totalRecovered,
    recoveryRate: totalOverdue > 0 ? (totalRecovered / totalOverdue) * 100 : 0,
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
    breachRate: active.length > 0 ? (breached / active.length) * 100 : 0,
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
        recoveryRate: agencyCases.length > 0 ? (resolved.length / agencyCases.length) * 100 : 0,
        avgResolutionDays:
          resolved.length > 0
            ? Math.round(resolved.reduce((total, c) => total + c.agingDays, 0) / resolved.length)
            : 0,
        slaCompliance:
          agencyCases.length > 0
            ? (agencyCases.filter((c) => c.slaStatus === "on-track").length / agencyCases.length) * 100
            : 100,
        totalRecovered: sum(agencyCases, "paidAmount"),
        rank: 0,
        trend: "stable" as const,
      };
    })
    .sort((a, b) => b.recoveryRate - a.recoveryRate)
    .map((p, i) => ({ ...p, rank: i + 1 }));

  return { dashboardMetrics, slaMetrics, casesByStatus, casesByPriority, dcaPerformance };
}
