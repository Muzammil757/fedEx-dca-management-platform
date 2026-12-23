"use client";

// Dashboard: docs/design/screens/Dashboard.html.
import { useEffect, useState, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { DashboardLayout } from "@/components/DashboardLayout";
import { AlertCircle, AlertTriangle, ArrowRight, Calendar, Gavel, MessageSquare, Search, ShieldAlert, X, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import {
  Radar,
  RadarChart,
  PolarGrid,
  PolarAngleAxis,
  PolarRadiusAxis,
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as ChartTooltip,
  Legend,
} from "recharts";
import { toast } from "sonner";
import { KpiTile, MetricStrip, PageHeader, Panel, CaseId, todayEyebrow } from "@/components/shared/page";
import { Bar, PriorityPill, RecoveryBar, StatusDot, WorkflowTag, type Tone } from "@/components/shared/status";
import { ChartSkeleton, EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { CHART, axisTick, gridProps, legendProps, tooltipProps } from "@/components/shared/chart";
import { useAppData } from "@/lib/data/app-data-context";
import { probabilityPercent } from "@/components/cases/engine-panels";
import { outstandingOf, STATUS_META } from "@/components/cases/case-display";
import { useAuth } from "@/lib/auth/auth-context";
import { caseApi, type ApiResult } from "@/lib/data/case-api";
import type { Case, CaseStatus, DashboardKpis } from "@/lib/data/types";
import { formatInr, formatPercent, round1 } from "@/lib/format";
import { allowedTransitions, canAllocate, isOpenStatus, type WorkflowActor } from "@/lib/workflow/case-workflow";
import { cn } from "@/lib/utils";
import { useIsPhone } from "@/hooks/use-phone";

// A chart with nothing to draw says so instead of drawing empty axes.
function NoChartData({ message = "Not enough history yet", height = 200 }: { message?: string; height?: number }) {
  return (
    <EmptyState className="py-0">
      <span className="flex items-center justify-center" style={{ minHeight: height - 2 }}>{message}</span>
    </EmptyState>
  );
}

// Relative time helper
function getRelativeTime(dateString: string): string {
  const date = new Date(dateString);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);

  if (diffMins < 1) return "Just now";
  if (diffMins < 60) return `${diffMins} min ago`;
  if (diffHours < 24) return `${diffHours} hour${diffHours > 1 ? "s" : ""} ago`;
  return `${diffDays} day${diffDays > 1 ? "s" : ""} ago`;
}

// Top KPI tiles. `change` is shown only when it compares with a real
// previous-period value (this month's payments against last month's).
type DashboardTile = {
  title: string;
  value: string;
  change?: string;
  trend?: "up" | "down";
  importance: string;
  subtext: string;
  tooltip: string;
};

function getKPIsFromData(data: ReturnType<typeof useAppData>["data"]): DashboardTile[] {
  if (!data) {
    return [
      { title: "SLA Breaches", value: "0", importance: "critical", subtext: "Loading...", tooltip: "" },
      { title: "High-Risk Accounts", value: "0", importance: "warning", subtext: "Loading...", tooltip: "" },
      { title: "Active Cases", value: "0", importance: "attention", subtext: "Loading...", tooltip: "" },
      { title: "Outstanding (Open)", value: formatInr(0), importance: "neutral", subtext: "Loading...", tooltip: "" },
      { title: "Expected Recoveries", value: formatInr(0), importance: "healthy", subtext: "Loading...", tooltip: "" },
      { title: "Recovered This Month", value: formatInr(0), importance: "healthy", subtext: "Loading...", tooltip: "" },
    ];
  }

  const { dashboardMetrics, slaMetrics, casesByPriority } = data;
  const thisMonth = data.kpis?.trend.at(-1);
  const lastMonth = data.kpis?.trend.at(-2);
  const monthDelta = thisMonth && lastMonth ? thisMonth.totalRecovered - lastMonth.totalRecovered : null;
  const highRiskCount = (casesByPriority?.high || 0) + (casesByPriority?.critical || 0);

  return [
    {
      title: "SLA Breaches",
      value: String(slaMetrics?.breached || 0),
      importance: slaMetrics?.breached && slaMetrics.breached > 0 ? "critical" : "healthy",
      subtext: `${slaMetrics?.atRisk || 0} at risk`,
      tooltip: `${slaMetrics?.breached || 0} cases have passed an SLA deadline.`,
    },
    {
      title: "High-Risk Accounts",
      value: String(highRiskCount),
      importance: highRiskCount > 0 ? "warning" : "healthy",
      subtext: `${casesByPriority?.critical || 0} critical priority`,
      tooltip: `${highRiskCount} cases flagged as high or critical priority.`,
    },
    {
      title: "Active Cases",
      value: String(dashboardMetrics?.activeCases || 0),
      importance: "attention",
      subtext: `${dashboardMetrics?.unassignedCases || 0} unassigned`,
      tooltip: `Total active recovery cases. ${dashboardMetrics?.unassignedCases || 0} pending assignment.`,
    },
    {
      title: "Outstanding (Open)",
      value: formatInr(dashboardMetrics?.outstandingOpen ?? 0),
      importance: "neutral",
      subtext: `Across ${dashboardMetrics?.openCases ?? 0} open cases`,
      tooltip: "Still owed on open cases: overdue amount minus payments. Closed history is not included.",
    },
    {
      title: "Expected Recoveries",
      value: formatInr(dashboardMetrics?.expectedRecoveryOpen ?? 0),
      importance: "healthy",
      subtext: `${dashboardMetrics?.scoredOpenCases ?? 0} scored open cases`,
      tooltip: "Outstanding amount of each open case times its recovery probability.",
    },
    {
      title: "Recovered This Month",
      value: formatInr(thisMonth?.totalRecovered ?? 0),
      ...(monthDelta !== null && {
        change: `${monthDelta >= 0 ? "+" : "-"}${formatInr(Math.abs(monthDelta))}`,
        trend: monthDelta >= 0 ? ("up" as const) : ("down" as const),
      }),
      importance: "healthy",
      subtext: lastMonth ? `${formatInr(lastMonth.totalRecovered)} last month` : "Payments received",
      tooltip: "Payments received this calendar month; the badge compares with last month.",
    },
  ];
}

// Customer type for Priority Queue - populated from backend
interface PriorityCustomer {
  id: number;
  caseId: string;
  name: string;
  amount: string;
  creditScore: number;
  status: string;
  priority: "high" | "medium" | "low" | "critical";
  timeLeft: string;
  daysOverdue: number;
  allocatedTo: string | null;
  createdAt: string;
  raw: Case;
}

// Empty initial - will be populated from backend
const initialCustomers: PriorityCustomer[] = [];

type Customer = PriorityCustomer;

interface ActivityItem {
  id: string;
  caseId: string | null; // set when the log entry is about a case
  caseName: string;
  action: string;
  time: string;
  timestamp: number;
  status: "critical" | "success" | "warning";
}

// Section 8 KPIs (docs/PLAN.md) from the scoped dashboard response.
const pct = formatPercent;

// The trend needs at least two months with something measured.
const hasTrendHistory = (k: DashboardKpis) =>
  k.trend.filter((m) => m.finishedCases > 0 || m.recoveryRate !== null || m.slaCompliance !== null).length >= 2;

function kpiTiles(k: DashboardKpis) {
  return [
    { label: "Recovery rate (12 months)", value: pct(k.recoveryRate12m), note: "Paid ÷ overdue of finished cases" },
    { label: "Average ageing (open)", value: k.avgAgeingOpenDays === null ? "–" : `${k.avgAgeingOpenDays} d`, note: "Days past due, open cases" },
    { label: "Escalation rate", value: pct(k.escalationRate), note: "Escalated ÷ open cases" },
    { label: `SLA compliance (${k.windowDays} d)`, value: pct(k.slaCompliance), note: `${k.slaCasesDue} case(s) with a deadline due` },
    {
      label: `Median first contact (${k.windowDays} d)`,
      value: k.medianFirstContactHours === null ? "–" : `${k.medianFirstContactHours.toFixed(1)} h`,
      note: "Assignment to first contact",
    },
    {
      label: `Audit coverage (${k.windowDays} d)`,
      value: pct(k.auditCoverage.percent),
      note: `${k.auditCoverage.audited} of ${k.auditCoverage.total} changes audited`,
    },
  ];
}

// Escalation radar: shares of the active cases (the same cases as the
// tiles), to 1 decimal. Null when there are no active cases.
function computeRadarData(data: ReturnType<typeof useAppData>["data"]) {
  const active = data?.cases ?? [];
  if (active.length === 0) return null;
  const share = (count: number) => round1((count / active.length) * 100);
  return [
    { metric: "SLA Breaches", value: share(active.filter(c => c.slaStatus === "breached").length), fullMark: 100 },
    { metric: "Legal Escalations", value: share(active.filter(c => c.status === "legal_review").length), fullMark: 100 },
    { metric: "Negotiations", value: share(active.filter(c => c.status === "negotiating").length), fullMark: 100 },
    { metric: "High-Risk", value: share(active.filter(c => c.priority === "high" || c.priority === "critical").length), fullMark: 100 },
  ];
}

// Banner from the same figures as the tiles.
function computeInsightState(data: ReturnType<typeof useAppData>["data"]) {
  if (!data) return { state: "normal" as const, message: "", action: "View cases" };

  const breachedCount = data.slaMetrics?.breached || 0;
  const atRiskCount = data.slaMetrics?.atRisk || 0;

  if (breachedCount > 0) {
    return {
      state: "crisis" as const,
      message: `${breachedCount} SLA ${breachedCount === 1 ? "breach" : "breaches"} · ${formatInr(data.slaMetrics.breachedOutstanding ?? 0)} outstanding on breached cases`,
      action: "View breached cases",
    };
  }
  if (atRiskCount > 0) {
    return {
      state: "risk" as const,
      message: `${atRiskCount} ${atRiskCount === 1 ? "case" : "cases"} at risk of an SLA breach`,
      action: "Review at-risk cases",
    };
  }
  return {
    state: "normal" as const,
    message: "No SLA breaches or at-risk cases",
    action: "View cases",
  };
}

// Drill-down rows for each tile, from the same scoped data.
function computeKpiBreakdowns(data: ReturnType<typeof useAppData>["data"]): Record<string, { label: string; value: string }[]> {
  if (!data) return {};
  const active = data.cases ?? [];
  const open = active.filter(c => isOpenStatus(c.status));

  const slaBreachesByDca = (data.dcaPerformance ?? [])
    .map(dca => ({
      label: dca.agency.agencyName,
      count: active.filter(c => c.dcaAgencyId === dca.agency.id && c.slaStatus === "breached").length,
    }))
    .filter(d => d.count > 0)
    .map(d => ({ label: d.label, value: `${d.count} ${d.count === 1 ? "breach" : "breaches"}` }));

  const criticalCases = active.filter(c => c.priority === "critical");
  const highCases = active.filter(c => c.priority === "high");
  const breachedCases = active.filter(c => c.slaStatus === "breached");

  const activeCasesBreakdown = [
    { label: "Allocated", value: `${data.casesByStatus?.allocated || 0} cases` },
    { label: "Negotiating", value: `${data.casesByStatus?.negotiating || 0} cases` },
    { label: "Payment Plan", value: `${data.casesByStatus?.payment_plan || 0} cases` },
    { label: "Legal", value: `${data.casesByStatus?.legal_review || 0} cases` },
  ].filter(d => d.value !== "0 cases");

  // Outstanding on open cases, by size.
  const ranges = [
    { label: "₹1.0L and over", min: 100000, max: Infinity },
    { label: "₹50.0K – ₹1.0L", min: 50000, max: 100000 },
    { label: "₹20.0K – ₹50.0K", min: 20000, max: 50000 },
    { label: "Under ₹20.0K", min: 0, max: 20000 },
  ];
  const outstandingBreakdown = ranges
    .map(r => {
      const amounts = open.map(outstandingOf).filter(v => v >= r.min && v < r.max);
      return { label: r.label, count: amounts.length, total: amounts.reduce((t, v) => t + v, 0) };
    })
    .filter(r => r.count > 0)
    .map(r => ({ label: `${r.label} (${r.count})`, value: formatInr(r.total) }));

  // Expected recovery (outstanding × probability) by probability band.
  const expectedIn = (min: number, max: number) =>
    open.reduce((t, c) => {
      const p = probabilityPercent(c.recoveryProbability);
      return p !== null && p >= min && p < max ? t + outstandingOf(c) * (p / 100) : t;
    }, 0);

  const trend = data.kpis?.trend ?? [];
  const thisMonth = trend.at(-1);
  const lastMonth = trend.at(-2);

  return {
    "SLA Breaches": slaBreachesByDca.length > 0 ? slaBreachesByDca : [{ label: "No SLA breaches", value: "0" }],
    "High-Risk Accounts": [
      { label: "Critical Priority", value: `${criticalCases.length} accounts` },
      { label: "High Priority", value: `${highCases.length} accounts` },
      { label: "SLA Breached", value: `${breachedCases.length} accounts` },
    ].filter(d => d.value !== "0 accounts"),
    "Active Cases": activeCasesBreakdown.length > 0 ? activeCasesBreakdown : [{ label: "No active cases", value: "0" }],
    "Outstanding (Open)": outstandingBreakdown.length > 0 ? outstandingBreakdown : [{ label: "Nothing outstanding", value: formatInr(0) }],
    "Expected Recoveries": [
      { label: "High probability (80% and over)", value: formatInr(expectedIn(80, 101)) },
      { label: "Medium (50–80%)", value: formatInr(expectedIn(50, 80)) },
      { label: "Low (under 50%)", value: formatInr(expectedIn(0, 50)) },
    ],
    "Recovered This Month": [
      { label: "This month", value: formatInr(thisMonth?.totalRecovered ?? 0) },
      { label: "Last month", value: formatInr(lastMonth?.totalRecovered ?? 0) },
    ],
  };
}

const initialActivities: ActivityItem[] = [];

// Alert strip under the title: breaches in brick, at-risk in amber.
const STRIP_STYLE = {
  crisis: { box: "border-danger-border bg-alert-bg text-alert-fg", icon: "text-danger", link: "text-danger-fg hover:text-danger" },
  risk: { box: "border-rec-border bg-warning-bg text-warning-fg", icon: "text-warning", link: "text-warning-fg hover:text-gold-hover" },
} as const;

// Ageing bands: green for the first, gold for the middle, brick for the oldest.
function ageingColor(index: number, count: number): string {
  if (index === 0) return "bg-success";
  if (index >= count - 1) return "bg-danger";
  return "bg-gold";
}

function timeTone(timeLeft: string): Tone {
  if (timeLeft === "Breached") return "danger";
  if (timeLeft.endsWith("h left")) return "warning";
  if (timeLeft.endsWith("d left")) return "success";
  return "neutral";
}

const ACTIVITY_TONE: Record<ActivityItem["status"], Tone> = {
  critical: "danger",
  warning: "warning",
  success: "success",
};

export default function HomePage() {
  const router = useRouter();
  const { data, isLoading: isDataLoading, error: dataError, refresh, caseChanged } = useAppData();
  const isPhone = useIsPhone();
  // Queue buttons follow the case workflow (docs/PLAN.md section 6): each
  // shows only when the server will accept that action from this user.
  const { user } = useAuth();
  const actor: WorkflowActor | null = user
    ? { id: user.id, role: user.role, agencyId: user.agencyId ?? null }
    : null;
  // Cost of collection is for the admin and DCA managers, not agents.
  const isAgent = user?.role === "dca_agent";
  const [customers, setCustomers] = useState<Customer[]>(initialCustomers);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [selectedDCA, setSelectedDCA] = useState<{ id: string; name: string; rate: number; specialisation: string } | null>(null);
  const [allocationReason, setAllocationReason] = useState("");
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [busyCaseId, setBusyCaseId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [dateFilter, setDateFilter] = useState<{ start: string; end: string }>({ start: "", end: "" });
  const [activities, setActivities] = useState<ActivityItem[]>(initialActivities);
  const [selectedKPI, setSelectedKPI] = useState<DashboardTile | null>(null);
  const [isKPISheetOpen, setIsKPISheetOpen] = useState(false);
  // One tooltip at a time: the open tile's title, or null.
  const [openTip, setOpenTip] = useState<string | null>(null);

  const kpis = useMemo(() => getKPIsFromData(data), [data]);
  // First load (no data yet) shows skeletons; a failed first load shows Retry.
  const firstLoad = !data && isDataLoading;
  const loadFailed = !data && !isDataLoading && Boolean(dataError);
  const retry = () => void refresh();

  // Backend cases in priority-queue order.
  useEffect(() => {
    if (data?.cases && data.cases.length > 0) {
      // Critical first, then high, medium, low; older cases first.
      const sortedCases = [...data.cases].sort((a, b) => {
        const priorityOrder = { critical: 0, high: 1, medium: 2, low: 3 };
        const aPriority = priorityOrder[a.priority as keyof typeof priorityOrder] ?? 2;
        const bPriority = priorityOrder[b.priority as keyof typeof priorityOrder] ?? 2;
        if (aPriority !== bPriority) return aPriority - bPriority;
        return b.agingDays - a.agingDays;
      });

      const transformedCustomers: Customer[] = sortedCases.map((c, index) => {
        // From the computed SLA: the next open deadline, if any.
        let timeLeft = `${c.agingDays}d overdue`;
        const hoursLeft = c.timeRemaining;
        if (c.slaStatus === "breached" || (hoursLeft !== null && hoursLeft <= 0)) {
          timeLeft = "Breached";
        } else if (hoursLeft !== null) {
          timeLeft = hoursLeft < 24 ? `${hoursLeft}h left` : `${Math.ceil(hoursLeft / 24)}d left`;
        }

        let status = "Low Risk";
        if (c.slaStatus === "breached" || c.priority === "critical") {
          status = "Critical";
        } else if (c.slaStatus === "at-risk" || c.priority === "high") {
          status = "High Risk";
        } else if (c.priority === "medium") {
          status = "Medium Risk";
        }

        return {
          id: index + 1,
          caseId: c.caseNumber,
          name: c.customer?.name || "Unknown customer",
          amount: formatInr(outstandingOf(c)),
          creditScore: c.customer?.creditScore || 600,
          status,
          priority: c.priority as PriorityCustomer["priority"],
          timeLeft,
          daysOverdue: c.agingDays,
          allocatedTo: c.dcaAgency?.agencyName || null,
          createdAt: c.createdAt.split("T")[0],
          raw: c,
        };
      });
      setCustomers(transformedCustomers);
    }
  }, [data?.cases]);

  useEffect(() => {
    if (data?.activities && data.activities.length > 0) {
      const transformedActivities: ActivityItem[] = data.activities.slice(0, 10).map((a, index) => ({
        id: a.id,
        caseId: a.entityType === "case" ? a.entityId : null,
        caseName: a.entityName || `Case ${index + 1}`,
        action: a.action,
        time: getRelativeTime(a.createdAt),
        timestamp: new Date(a.createdAt).getTime(),
        status: a.action.includes("escalat") ? "critical" : a.action.includes("resolv") || a.action.includes("payment") ? "success" : "warning",
      }));
      setActivities(transformedActivities);
    }
  }, [data?.activities]);

  // Search and date filters on the queue.
  const filteredCustomers = useMemo(() => {
    let filtered = [...customers];
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase();
      filtered = filtered.filter(c =>
        c.name.toLowerCase().includes(query) ||
        c.caseId.toLowerCase().includes(query) ||
        c.status.toLowerCase().includes(query)
      );
    }
    if (dateFilter.start) filtered = filtered.filter(c => c.createdAt >= dateFilter.start);
    if (dateFilter.end) filtered = filtered.filter(c => c.createdAt <= dateFilter.end);
    return filtered;
  }, [customers, searchQuery, dateFilter]);

  // What this user may do with a queue row (mirrors the server's checks).
  const actionsFor = (customer: Customer) => {
    const c = customer.raw;
    const targets = actor ? allowedTransitions(c, actor).map((t) => t.to) : [];
    return {
      allocate: Boolean(actor && c.status === "unassigned" && canAllocate(c, actor)),
      legal: targets.includes("legal_review"),
      escalate: targets.includes("escalated"),
      negotiate: targets.includes("negotiating"),
    };
  };

  // Runs one case action, then shows the case the server returned.
  const runCaseAction = async (
    customer: Customer,
    action: () => Promise<ApiResult<{ case: Case }>>,
    done: string
  ) => {
    setBusyCaseId(customer.raw.id);
    const result = await action();
    setBusyCaseId(null);
    if (!result.ok) {
      toast.error(`${customer.caseId}: not changed`, { description: result.error });
      return false;
    }
    caseChanged(result.data.case);
    toast.success(`${customer.caseId}: ${done}`);
    return true;
  };

  const changeStatus = (customer: Customer, status: CaseStatus, done: string) =>
    runCaseAction(customer, () => caseApi.changeStatus(customer.raw.id, status), done);

  // Allocate: pick an agency (an override of the engine, so a reason is required)
  const handleAllocate = (customer: Customer) => {
    setSelectedCustomer(customer);
    setSelectedDCA(null);
    setAllocationReason("");
    setIsDialogOpen(true);
  };

  const handleConfirmAllocation = async () => {
    if (!selectedCustomer || !selectedDCA || !allocationReason.trim()) return;
    const ok = await runCaseAction(
      selectedCustomer,
      () =>
        caseApi.allocate(selectedCustomer.raw.id, {
          mode: "override",
          agencyId: selectedDCA.id,
          reason: allocationReason.trim(),
        }),
      `allocated to ${selectedDCA.name}`
    );
    if (ok) {
      setIsDialogOpen(false);
      setSelectedCustomer(null);
      setSelectedDCA(null);
    }
  };

  // Best DCA: the allocation engine picks the agency.
  const handleBestDCA = async (customer: Customer) => {
    setBusyCaseId(customer.raw.id);
    const result = await caseApi.allocate(customer.raw.id, { mode: "auto" });
    setBusyCaseId(null);
    if (!result.ok) {
      toast.error(`${customer.caseId}: not allocated`, { description: result.error });
      return;
    }
    caseChanged(result.data.case);
    if (result.data.allocated) {
      toast.success(`${customer.caseId}: allocated by the engine`, {
        description: result.data.case.dcaAgency?.agencyName,
      });
    } else {
      toast.warning(`${customer.caseId}: no agency could take it`, {
        description: result.data.reason ?? undefined,
      });
    }
  };

  const handleKPIClick = (kpi: DashboardTile) => {
    setOpenTip(null);
    setSelectedKPI(kpi);
    setIsKPISheetOpen(true);
  };

  const clearDateFilter = () => setDateFilter({ start: "", end: "" });

  const computedInsight = useMemo(() => computeInsightState(data), [data]);
  const radarData = useMemo(() => computeRadarData(data), [data]);
  const kpiBreakdowns = useMemo(() => computeKpiBreakdowns(data), [data]);

  // Active agencies for manual allocation, with their recovery rate.
  const dcas = useMemo(
    () =>
      (data?.dcaAgencies ?? [])
        .filter((agency) => agency.status === "active")
        .map((agency) => ({
          id: agency.id,
          name: agency.agencyName,
          rate: data?.dcaPerformance?.find((p) => p.agency.id === agency.id)?.recoveryRate ?? 0,
          specialisation: agency.specialization || "General",
        })),
    [data?.dcaAgencies, data?.dcaPerformance]
  );

  const stripLink =
    computedInsight.state === "crisis"
      ? "/sla-monitoring?filter=breached"
      : computedInsight.state === "risk"
        ? "/sla-monitoring?filter=at-risk"
        : "/cases";

  const partners = (data?.dcaPerformance ?? []).slice(0, 3);

  return (
    <TooltipProvider delayDuration={300}>
      <DashboardLayout>
        <div className="flex flex-col gap-[22px]">
          <PageHeader eyebrow={todayEyebrow()} title="Recovery overview" />

          {/* First load failed: one Retry for the whole page. */}
          {loadFailed && (
            <ErrorState message={`The dashboard could not be loaded. ${dataError}`} onRetry={retry} />
          )}

          {/* Alert strip: only when there are breaches or at-risk cases. */}
          {firstLoad ? (
            <div className="h-[50px] animate-pulse rounded-[10px] bg-divider" aria-hidden="true" />
          ) : (
            computedInsight.state !== "normal" && (
              <div
                role="status"
                className={cn(
                  "flex flex-wrap items-center gap-3 rounded-[10px] border px-[18px] py-3.5 text-sm",
                  STRIP_STYLE[computedInsight.state].box
                )}
              >
                {computedInsight.state === "crisis" ? (
                  <AlertCircle className={cn("size-[18px] shrink-0", STRIP_STYLE.crisis.icon)} strokeWidth={1.8} aria-hidden="true" />
                ) : (
                  <AlertTriangle className={cn("size-[18px] shrink-0", STRIP_STYLE.risk.icon)} strokeWidth={1.8} aria-hidden="true" />
                )}
                <span className="font-medium">{computedInsight.message}</span>
                <Link href={stripLink} className={cn("ml-auto inline-flex min-h-11 items-center", STRIP_STYLE[computedInsight.state].link)}>
                  {computedInsight.action}
                </Link>
              </div>
            )
          )}

          {/* KPI tiles: click for the breakdown. */}
          <section aria-label="Key figures" className="grid grid-cols-2 gap-2.5 sm:grid-cols-[repeat(auto-fit,minmax(min(100%,190px),1fr))] sm:gap-3.5">
            {firstLoad || loadFailed
              ? Array.from({ length: 6 }, (_, i) => (
                  <div key={i} className="h-[92px] animate-pulse rounded-lg bg-divider sm:h-[122px]" aria-hidden="true" />
                ))
              : kpis.map((kpi) => (
                  <Tooltip
                    key={kpi.title}
                    open={openTip === kpi.title}
                    onOpenChange={(open) => setOpenTip(open ? kpi.title : null)}
                  >
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        onClick={() => handleKPIClick(kpi)}
                        className="cursor-pointer rounded-lg text-left transition-colors [&>div]:h-full [&>div]:hover:border-control-border"
                      >
                        <KpiTile
                          label={kpi.title}
                          value={kpi.value}
                          note={kpi.change ? `${kpi.trend === "up" ? "↑" : "↓"} ${kpi.change.replace(/^[+-]/, "")} vs last month` : kpi.subtext}
                          tone={kpi.change && kpi.trend === "up" ? "positive" : "muted"}
                        />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom" className="max-w-xs">
                      {kpi.tooltip}
                    </TooltipContent>
                  </Tooltip>
                ))}
          </section>

          {/* Section 8 KPIs: recovery, ageing, escalation, SLA, first contact, audit */}
          {firstLoad ? (
            <div className="h-[74px] animate-pulse rounded-lg bg-divider" aria-hidden="true" />
          ) : (
            data?.kpis && <MetricStrip items={kpiTiles(data.kpis).map((tile) => ({ label: tile.label, value: tile.value }))} />
          )}

          {/* Priority queue + ageing */}
          <div className="flex flex-wrap gap-[18px]">
            <Panel
              divided
              title="Priority queue"
              action={
                <Link href="/cases" className="inline-flex min-h-11 items-center text-[13px]">
                  All cases
                </Link>
              }
              className="flex-[2_1_560px]"
            >
              <div className="flex flex-wrap items-center gap-2 border-b border-divider px-4 py-3 sm:px-5">
                <div className="relative min-w-[min(100%,200px)] flex-1 max-sm:basis-full">
                  <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                  <Input
                    type="text"
                    aria-label="Filter the queue"
                    placeholder="Filter by name, case or risk"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="h-10 pl-9 text-sm"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      aria-label="Clear filter"
                      onClick={() => setSearchQuery("")}
                      className="absolute top-1/2 right-1 flex size-9 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:text-ink"
                    >
                      <X className="size-4" />
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2 max-sm:w-full sm:flex-wrap">
                  <Calendar className="size-4 text-muted-foreground" aria-hidden="true" />
                  <Input
                    type="date"
                    aria-label="Created from"
                    value={dateFilter.start}
                    onChange={(e) => setDateFilter(prev => ({ ...prev, start: e.target.value }))}
                    className="h-10 w-[150px] text-sm max-sm:w-auto max-sm:min-w-0 max-sm:flex-1"
                  />
                  <span className="text-sm text-muted-foreground">to</span>
                  <Input
                    type="date"
                    aria-label="Created until"
                    value={dateFilter.end}
                    onChange={(e) => setDateFilter(prev => ({ ...prev, end: e.target.value }))}
                    className="h-10 w-[150px] text-sm max-sm:w-auto max-sm:min-w-0 max-sm:flex-1"
                  />
                  {(dateFilter.start || dateFilter.end) && (
                    <Button variant="ghost" size="icon" onClick={clearDateFilter} aria-label="Clear dates">
                      <X className="size-4" />
                    </Button>
                  )}
                </div>
              </div>

              {firstLoad ? (
                <LoadingState rows={5} className="p-5" label="Loading the priority queue" />
              ) : loadFailed ? (
                <div className="p-5">
                  <ErrorState message="The priority queue could not be loaded." onRetry={retry} />
                </div>
              ) : filteredCustomers.length === 0 ? (
                <div className="p-5">
                  <EmptyState>
                    {customers.length === 0 ? "No active cases. New cases appear here in priority order." : "No cases match these filters."}
                  </EmptyState>
                </div>
              ) : (
                <>
                <ul className="divide-y divide-divider border-t border-divider sm:hidden">
                  {filteredCustomers.map((customer) => (
                    <li key={customer.id}>
                      <Link
                        href={`/cases/${customer.raw.id}`}
                        className="flex flex-col gap-1 px-4 py-3 hover:bg-selected/70 active:bg-selected/70"
                      >
                        <span className="flex items-center justify-between gap-2">
                          <CaseId>{customer.caseId}</CaseId>
                          <PriorityPill priority={customer.raw.priority} score={customer.raw.priorityScore} />
                        </span>
                        <span className="flex items-baseline justify-between gap-3 text-sm">
                          <span className="min-w-0 truncate font-medium">{customer.name}</span>
                          <span className="shrink-0 tabular-nums">{customer.amount}</span>
                        </span>
                        <span className="truncate text-xs text-muted-foreground">{customer.allocatedTo ?? "Unassigned"}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
                <div className="relative overflow-x-auto max-sm:hidden">
                  <table className="w-full min-w-[860px] border-collapse text-sm">
                    <thead>
                      <tr className="eyebrow text-left">
                        <th scope="col" className="px-5 py-2.5 font-medium">Case</th>
                        <th scope="col" className="px-2 py-2.5 font-medium">Customer</th>
                        <th scope="col" className="px-2 py-2.5 text-right font-medium">Outstanding</th>
                        <th scope="col" className="px-2 py-2.5 text-right font-medium">Recovery</th>
                        <th scope="col" className="px-2 py-2.5 font-medium">Priority</th>
                        <th scope="col" className="px-2 py-2.5 font-medium">SLA</th>
                        <th scope="col" className="px-2 py-2.5 font-medium">Status</th>
                        <th scope="col" className="py-2.5 pr-5 pl-2 text-right font-medium">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredCustomers.map((customer) => {
                        const can = actionsFor(customer);
                        const busy = busyCaseId === customer.raw.id;
                        const none = !can.allocate && !can.legal && !can.escalate && !can.negotiate;
                        const recovery = probabilityPercent(customer.raw.recoveryProbability);
                        return (
                          <tr key={customer.id} className="border-t border-divider hover:bg-selected/70">
                            <td className="px-5 py-3">
                              <Link href={`/cases/${customer.raw.id}`} className="hover:underline">
                                <CaseId>{customer.caseId}</CaseId>
                              </Link>
                            </td>
                            <td className="px-2 py-3">
                              {customer.name}
                              <div className="text-xs text-muted-foreground">{customer.allocatedTo ?? "Unassigned"}</div>
                            </td>
                            <td className="px-2 py-3 text-right whitespace-nowrap tabular-nums">{customer.amount}</td>
                            <td className="px-2 py-3 text-right whitespace-nowrap tabular-nums">
                              {recovery === null ? <span className="text-muted-foreground">—</span> : formatPercent(recovery)}
                            </td>
                            <td className="px-2 py-3">
                              <PriorityPill priority={customer.raw.priority} score={customer.raw.priorityScore} />
                            </td>
                            <td className="px-2 py-3">
                              <StatusDot tone={timeTone(customer.timeLeft)}>{customer.timeLeft}</StatusDot>
                            </td>
                            <td className="px-2 py-3">
                              <WorkflowTag>{STATUS_META[customer.raw.status]?.label ?? customer.raw.status}</WorkflowTag>
                            </td>
                            <td className="py-3 pr-5 pl-2">
                              <div className="flex items-center justify-end gap-1.5">
                                {can.allocate && (
                                  <Button size="sm" disabled={busy} onClick={() => void handleBestDCA(customer)}>
                                    <Zap aria-hidden="true" /> Best DCA
                                  </Button>
                                )}
                                {can.allocate && (
                                  <Button size="sm" variant="outline" disabled={busy} onClick={() => handleAllocate(customer)}>
                                    Allocate
                                  </Button>
                                )}
                                {can.legal && (
                                  <Button
                                    size="sm"
                                    variant="destructive"
                                    disabled={busy}
                                    onClick={() => void changeStatus(customer, "legal_review", "sent to legal review")}
                                  >
                                    <Gavel aria-hidden="true" /> Legal
                                  </Button>
                                )}
                                {can.escalate && (
                                  <Button
                                    size="sm"
                                    variant="destructive"
                                    disabled={busy}
                                    onClick={() => void changeStatus(customer, "escalated", "escalated")}
                                  >
                                    <ShieldAlert aria-hidden="true" /> Escalate
                                  </Button>
                                )}
                                {can.negotiate && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={busy}
                                    onClick={() => void changeStatus(customer, "negotiating", "moved to negotiating")}
                                  >
                                    <MessageSquare aria-hidden="true" /> Negotiate
                                  </Button>
                                )}
                                {none && <span className="text-muted-foreground">—</span>}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                </>
              )}
            </Panel>

            <Panel title="Ageing of open cases" className="flex-[1_1_300px]" bodyClassName="pt-2">
              {firstLoad ? (
                <LoadingState rows={4} rowClassName="h-9" label="Loading ageing" />
              ) : loadFailed ? (
                <ErrorState message="Ageing could not be loaded." onRetry={retry} />
              ) : !data?.kpis || data.kpis.ageingBuckets.every((b) => b.cases === 0) ? (
                <NoChartData message="No open cases" height={160} />
              ) : (
                (() => {
                  const buckets = data.kpis.ageingBuckets;
                  const most = Math.max(1, ...buckets.map((b) => b.cases));
                  return (
                    <div className="flex flex-col gap-3.5">
                      {buckets.map((bucket, i) => (
                        <div key={bucket.label}>
                          <div className="mb-1.5 flex justify-between text-sm">
                            <span>{bucket.label}</span>
                            <span className="tabular-nums">{bucket.cases}</span>
                          </div>
                          <Bar percent={(bucket.cases / most) * 100} colorClass={ageingColor(i, buckets.length)} />
                        </div>
                      ))}
                    </div>
                  );
                })()
              )}
            </Panel>
          </div>

          {/* Trend + agency scorecards */}
          <div className="flex flex-wrap gap-[18px]">
            <Panel title="12-month trend" className="flex-[2_1_560px]">
              {firstLoad ? (
                <ChartSkeleton height={220} />
              ) : loadFailed ? (
                <ErrorState message="The trend could not be loaded." onRetry={retry} />
              ) : !data?.kpis || !hasTrendHistory(data.kpis) ? (
                <NoChartData height={220} />
              ) : (
                <div className="h-[220px] w-full sm:h-[240px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={data.kpis.trend} margin={{ top: 8, right: 8, left: isPhone ? 0 : -12, bottom: 0 }}>
                      <CartesianGrid {...gridProps} />
                      <XAxis dataKey="month" tick={axisTick} axisLine={false} tickLine={false} interval={isPhone ? 2 : undefined} />
                      <YAxis domain={[0, 100]} tick={axisTick} unit="%" axisLine={false} tickLine={false} tickCount={isPhone ? 3 : undefined} width={isPhone ? 40 : undefined} />
                      <ChartTooltip
                        {...tooltipProps}
                        formatter={(value) => (typeof value === "number" ? formatPercent(value) : "–")}
                      />
                      <Legend {...legendProps} verticalAlign={isPhone ? "bottom" : "top"} align={isPhone ? "center" : "right"} height={isPhone ? 40 : 28} />
                      <Line type="monotone" dataKey="recoveryRate" name="Recovery rate" stroke={CHART.gold} strokeWidth={2} dot={false} connectNulls />
                      <Line type="monotone" dataKey="slaCompliance" name="SLA compliance" stroke={CHART.green} strokeWidth={2} dot={false} connectNulls />
                      <Line type="monotone" dataKey="escalationRate" name="Escalation rate" stroke={CHART.brick} strokeWidth={2} dot={false} connectNulls />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Panel>

            <Panel title="Agency scorecards" description="Recovery rate · active cases" className="flex-[1_1_300px]" bodyClassName="pt-1">
              {firstLoad ? (
                <LoadingState rows={3} rowClassName="h-11" label="Loading agencies" />
              ) : loadFailed ? (
                <ErrorState message="Agencies could not be loaded." onRetry={retry} />
              ) : partners.length === 0 ? (
                <EmptyState>No agency results yet.</EmptyState>
              ) : (
                partners.map((dca) => (
                  <div key={dca.agency.id} className="flex items-center gap-3 border-t border-divider py-[11px] first:border-t-0">
                    <div
                      aria-hidden="true"
                      className="flex size-8 shrink-0 items-center justify-center rounded-md bg-tile font-serif text-sidebar-active"
                    >
                      {dca.agency.agencyName.charAt(0)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm">{dca.agency.agencyName}</div>
                      <div className="text-xs text-muted-foreground">{dca.activeCases} active</div>
                    </div>
                    <div className="text-right text-sm tabular-nums">{formatPercent(dca.recoveryRate)}</div>
                  </div>
                ))
              )}
            </Panel>
          </div>

          {/* Escalation radar, recent activity, cost of collection */}
          <div className="flex flex-wrap gap-[18px]">
            <Panel title="Escalation radar" description="Share of active cases" className="flex-[1_1_300px]">
              {firstLoad ? (
                <ChartSkeleton height={200} />
              ) : loadFailed ? (
                <ErrorState message="The radar could not be loaded." onRetry={retry} />
              ) : !radarData ? (
                <NoChartData message="No active cases" />
              ) : (
                <>
                  <div className="h-[200px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <RadarChart cx="50%" cy="50%" outerRadius="70%" data={radarData}>
                        <PolarGrid stroke={CHART.grid} />
                        <PolarAngleAxis dataKey="metric" tick={{ ...axisTick, fontSize: isPhone ? 12 : 10 }} />
                        <PolarRadiusAxis angle={30} domain={[0, 100]} tick={isPhone ? false : { ...axisTick, fontSize: 9 }} tickCount={4} axisLine={false} />
                        <Radar name="Share" dataKey="value" stroke={CHART.brick} fill={CHART.brick} fillOpacity={0.14} strokeWidth={1.5} />
                      </RadarChart>
                    </ResponsiveContainer>
                  </div>
                  <dl className="mt-2 flex flex-col">
                    {radarData.map((item) => (
                      <div key={item.metric} className="flex items-center justify-between border-t border-divider py-2 text-sm first:border-t-0">
                        <dt className="text-muted-foreground">{item.metric}</dt>
                        <dd className="tabular-nums">{formatPercent(item.value)}</dd>
                      </div>
                    ))}
                  </dl>
                </>
              )}
            </Panel>

            <Panel title="Recent activity" className="flex-[2_1_420px]" bodyClassName="pt-1">
              {firstLoad ? (
                <LoadingState rows={5} rowClassName="h-10" label="Loading activity" />
              ) : loadFailed ? (
                <ErrorState message="Activity could not be loaded." onRetry={retry} />
              ) : activities.length === 0 ? (
                <EmptyState>No activity yet.</EmptyState>
              ) : (
                <ul className="flex flex-col">
                  {activities.slice(0, 5).map((activity) => {
                    const row = (
                      <>
                        <span className="min-w-0 flex-1">
                          <StatusDot tone={ACTIVITY_TONE[activity.status]} className="text-sm whitespace-normal">
                            {activity.action}
                          </StatusDot>
                          <span className="block pl-3.5 font-mono text-xs text-id">{activity.caseName}</span>
                        </span>
                        <span className="text-xs whitespace-nowrap text-muted-foreground">{activity.time}</span>
                        {activity.caseId && <ArrowRight className="size-3.5 text-muted-foreground" aria-hidden="true" />}
                      </>
                    );
                    return (
                      <li key={activity.id} className="border-t border-divider first:border-t-0">
                        {activity.caseId ? (
                          <Link
                            href={`/cases/${activity.caseId}`}
                            className="flex min-h-11 items-center gap-3 py-2.5 text-ink hover:bg-selected/70 hover:text-ink"
                          >
                            {row}
                          </Link>
                        ) : (
                          <div className="flex min-h-11 items-center gap-3 py-2.5">{row}</div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>

            {!isAgent && (
              <Panel title="Cost of collection" description="Commission ÷ recovered, 12 months" className="flex-[1_1_300px]" bodyClassName="pt-1">
                {firstLoad ? (
                  <LoadingState rows={3} rowClassName="h-11" label="Loading cost of collection" />
                ) : loadFailed ? (
                  <ErrorState message="Cost of collection could not be loaded." onRetry={retry} />
                ) : !data?.kpis || data.kpis.costOfCollection.length === 0 ? (
                  <EmptyState>No recoveries yet.</EmptyState>
                ) : (
                  data.kpis.costOfCollection.map((row) => (
                    <div key={row.agencyId} className="flex items-center justify-between gap-3 border-t border-divider py-[11px] text-sm first:border-t-0">
                      <div className="min-w-0">
                        <p className="truncate">{row.agencyName}</p>
                        <p className="text-xs text-muted-foreground">
                          {formatInr(row.commissionCost)} on {formatInr(row.totalRecovered)}
                        </p>
                      </div>
                      <span className="tabular-nums">{formatPercent(row.costPercent)}</span>
                    </div>
                  ))
                )}
              </Panel>
            )}
          </div>

          {/* Allocation dialog: a manual choice overrides the engine. */}
          <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
            <DialogContent className="sm:max-w-lg">
              <DialogHeader>
                <DialogTitle>Allocate {selectedCustomer?.caseId}</DialogTitle>
                {selectedCustomer && (
                  <DialogDescription>
                    {selectedCustomer.name} · {selectedCustomer.amount} outstanding · {selectedCustomer.status.toLowerCase()}
                  </DialogDescription>
                )}
              </DialogHeader>
              {selectedCustomer && (
                <div className="flex flex-col gap-4">
                  <fieldset>
                    <legend className="eyebrow mb-2">Pick an agency</legend>
                    {dcas.length === 0 ? (
                      <EmptyState>No active agencies.</EmptyState>
                    ) : (
                      <div className="overflow-hidden rounded-[10px] border border-border">
                        {dcas.map((dca) => (
                          <label
                            key={dca.id}
                            className={cn(
                              "flex min-h-12 cursor-pointer items-center gap-3 border-t border-divider px-3.5 py-2.5 text-sm first:border-t-0",
                              selectedDCA?.id === dca.id && "bg-selected"
                            )}
                          >
                            <input
                              type="radio"
                              name="dashboard-allocate-agency"
                              checked={selectedDCA?.id === dca.id}
                              onChange={() => setSelectedDCA(dca)}
                              className="size-4 accent-primary"
                            />
                            <span className="min-w-0 flex-1">
                              {dca.name}
                              <span className="block text-xs text-muted-foreground">{dca.specialisation}</span>
                            </span>
                            <RecoveryBar percent={dca.rate} />
                          </label>
                        ))}
                      </div>
                    )}
                  </fieldset>

                  <div>
                    <label htmlFor="allocation-override-reason" className="mb-1.5 block text-sm font-medium">
                      Reason for override <span className="text-danger">*</span>
                    </label>
                    <Input
                      id="allocation-override-reason"
                      value={allocationReason}
                      onChange={(e) => setAllocationReason(e.target.value)}
                      placeholder="Why this agency instead of the engine's choice?"
                      maxLength={500}
                    />
                    <p className="mt-1.5 text-xs text-muted-foreground">
                      A manual choice overrides the allocation engine and is recorded in the audit log.
                    </p>
                  </div>

                  <div className="flex flex-col-reverse gap-2.5 border-t border-divider pt-4 sm:flex-row sm:justify-end">
                    <Button variant="outline" onClick={() => setIsDialogOpen(false)}>
                      Cancel
                    </Button>
                    <Button
                      onClick={() => void handleConfirmAllocation()}
                      disabled={!selectedDCA || !allocationReason.trim() || busyCaseId !== null}
                    >
                      {selectedDCA ? `Allocate to ${selectedDCA.name}` : "Select an agency"}
                    </Button>
                  </div>
                </div>
              )}
            </DialogContent>
          </Dialog>

          {/* KPI drill-down */}
          <Sheet open={isKPISheetOpen} onOpenChange={setIsKPISheetOpen}>
            <SheetContent className="w-full sm:max-w-md">
              <SheetHeader className="px-5 pt-5">
                <SheetTitle>{selectedKPI?.title}</SheetTitle>
                {selectedKPI && <SheetDescription>{selectedKPI.tooltip}</SheetDescription>}
              </SheetHeader>
              {selectedKPI && (
                <div className="flex flex-col gap-6 overflow-y-auto px-5 pb-6">
                  <div className="rounded-lg border border-border bg-canvas px-5 py-4">
                    <p className="font-serif text-[34px] leading-tight tabular-nums">{selectedKPI.value}</p>
                    {selectedKPI.change ? (
                      <p className={cn("mt-1 text-[13px]", selectedKPI.trend === "up" ? "text-success" : "text-muted-foreground")}>
                        {selectedKPI.trend === "up" ? "↑" : "↓"} {selectedKPI.change.replace(/^[+-]/, "")} vs last month
                      </p>
                    ) : (
                      <p className="mt-1 text-[13px] text-muted-foreground">{selectedKPI.subtext}</p>
                    )}
                  </div>

                  <div>
                    <h3 className="eyebrow mb-2">Breakdown</h3>
                    <dl className="overflow-hidden rounded-[10px] border border-border bg-panel">
                      {(kpiBreakdowns[selectedKPI.title] ?? []).map((item, idx) => (
                        <div key={idx} className="flex items-center justify-between gap-3 border-t border-divider px-4 py-3 text-sm first:border-t-0">
                          <dt>{item.label}</dt>
                          <dd className="tabular-nums">{item.value}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>

                  <Button
                    onClick={() => {
                      setIsKPISheetOpen(false);
                      if (selectedKPI.importance === "critical") {
                        router.push("/sla-monitoring");
                      } else if (selectedKPI.title.includes("Risk")) {
                        router.push("/ai-insights");
                      } else {
                        router.push("/dca-performance");
                      }
                    }}
                  >
                    View full report <ArrowRight aria-hidden="true" />
                  </Button>
                </div>
              )}
            </SheetContent>
          </Sheet>
        </div>
      </DashboardLayout>
    </TooltipProvider>
  );
}
