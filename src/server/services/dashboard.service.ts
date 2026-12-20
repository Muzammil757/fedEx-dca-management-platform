// Dashboard figures, computed from the cases and agencies the caller may see
// (the same calculations the old /api/app-data route did over every case).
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
import type { AuthUser } from "./auth.service";
import { toAgencyDto, toCaseDto } from "./mappers";

const CLOSED_STATUSES: readonly string[] = ["resolved", "closed", "written_off"];
const isResolved = (c: Case) => c.status === "resolved" || c.status === "closed";
const sum = (cases: Case[], field: "overdueAmount" | "paidAmount") =>
  cases.reduce((total, c) => total + parseFloat(c[field] || "0"), 0);

export async function getDashboard(user: AuthUser) {
  const scope = scoped(user);
  const [caseRows, agencyRows] = await Promise.all([
    listCases(scope, {}),
    listAgencies(scope),
  ]);
  const cases = caseRows.map(toCaseDto);
  const agencies = agencyRows.map(toAgencyDto);

  const totalOverdue = sum(cases, "overdueAmount");
  const totalRecovered = sum(cases, "paidAmount");
  const count = (predicate: (c: Case) => boolean) => cases.filter(predicate).length;

  const dashboardMetrics: DashboardMetrics = {
    totalCases: cases.length,
    activeCases: count((c) => !CLOSED_STATUSES.includes(c.status)),
    resolvedCases: count(isResolved),
    unassignedCases: count((c) => c.status === "unassigned"),
    totalOverdue,
    totalRecovered,
    recoveryRate: totalOverdue > 0 ? (totalRecovered / totalOverdue) * 100 : 0,
    avgAgingDays:
      cases.length > 0
        ? Math.round(cases.reduce((total, c) => total + c.agingDays, 0) / cases.length)
        : 0,
  };

  const breached = count((c) => c.slaStatus === "breached");
  const slaMetrics: SlaMetrics = {
    onTrack: count((c) => c.slaStatus === "on-track"),
    atRisk: count((c) => c.slaStatus === "at-risk"),
    breached,
    totalAlerts: count((c) => c.slaStatus !== "on-track"),
    breachRate: cases.length > 0 ? (breached / cases.length) * 100 : 0,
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
    low: count((c) => c.priority === "low"),
    medium: count((c) => c.priority === "medium"),
    high: count((c) => c.priority === "high"),
    critical: count((c) => c.priority === "critical"),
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
