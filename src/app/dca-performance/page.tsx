"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import { DashboardLayout } from "@/components/DashboardLayout";
import { formatDateTime } from "@/components/cases/case-display";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  Flag,
  History,
  LayoutGrid,
  LayoutList,
  Mail,
  MoreVertical,
  Pause,
  Phone,
  Play,
  Printer,
  RefreshCw,
  Search,
  Target,
  Trophy,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { KpiTile, PageHeader, Panel } from "@/components/shared/page";
import { Bar, StatusDot, Tag, recoveryColor, type Tone } from "@/components/shared/status";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { useAppData } from "@/lib/data/app-data-context";
import { governanceApi, type Scorecard } from "@/lib/data/governance-api";
import { useAuth } from "@/lib/auth/auth-context";
import { AllocationSettings } from "@/components/agencies/allocation-settings";
import { isOpenStatus } from "@/lib/workflow/case-workflow";
import { formatInr, formatPercent, round1 } from "@/lib/format";
import { cn } from "@/lib/utils";
import { MoreMenu } from "@/components/shared/more-menu";
import { useIsPhone } from "@/hooks/use-phone";

// Types
interface DCA {
  id: string;
  name: string;
  email: string;
  phone: string;
  totalCases: number;
  activeCases: number;
  recovered: number;
  recoveryRate: number;
  slaCompliance: number;
  avgResolutionDays: number;
  totalRecovered: number;
  trend: "up" | "down" | "stable";
  rank: number;
  importance: "healthy" | "attention" | "warning" | "critical";
  status: "active" | "paused" | "flagged";
  specialization: "commercial" | "consumer" | "both";
  performanceTarget: number;
  notes: string;
  joinedDate: string;
  // Monthly recovery rate from the scorecard snapshots, oldest first.
  monthlyTrend: number[];
}

interface FunnelStage {
  id: string;
  stage: string;
  name: string;
  cases: number;
  recovered: number;
  value: string;
  valueNum: number;
  importance: "healthy" | "attention" | "warning" | "critical";
}

interface ActivityLog {
  id: string;
  action: string;
  dcaId: string;
  dcaName: string;
  user: string;
  timestamp: string;
}

// Initial empty state - populated from backend
const initialDCAs: DCA[] = [];

// Empty initial - computed from backend data
const initialFunnelStages: FunnelStage[] = [];

// Priority cases loaded from backend
const initialPriorityCases: { id: string; debtor: string; amount: number; type: string; priority: string }[] = [];

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// Health of an agency or a funnel stage.
const IMPORTANCE: Record<DCA["importance"], { tone: Tone; label: string }> = {
  critical: { tone: "danger", label: "Critical" },
  warning: { tone: "warning", label: "At risk" },
  attention: { tone: "neutral", label: "Watch" },
  healthy: { tone: "success", label: "Healthy" },
};

// Text colour that matches the recovery bar colour.
function recoveryText(rate: number) {
  if (rate >= 70) return "text-success-fg";
  if (rate >= 45) return "text-gold-text";
  return "text-danger-fg";
}

function slaTone(rate: number): Tone {
  if (rate >= 90) return "success";
  if (rate >= 85) return "warning";
  return "danger";
}

function efficiencyTone(score: number): Tone {
  if (score >= 85) return "success";
  if (score >= 75) return "neutral";
  if (score >= 65) return "warning";
  return "danger";
}

const TREND_BAR: Record<DCA["trend"], string> = {
  up: "bg-success",
  down: "bg-danger",
  stable: "bg-neutral",
};

// Monthly recovery rate from the agency's scorecard (months with a value).
function Sparkline({ data, trend, className }: { data: number[]; trend: DCA["trend"]; className?: string }) {
  if (data.length < 2) {
    return <span className="text-xs text-muted-foreground">Not enough history yet</span>;
  }
  const max = Math.max(...data);
  const min = Math.min(...data);
  const range = max - min || 1;

  return (
    <div
      className={cn("flex h-6 items-end gap-0.5", className)}
      role="img"
      aria-label={`Monthly recovery rate, ${data.length} months, trend ${trend}`}
    >
      {data.map((value, i) => (
        <div
          key={i}
          className={cn("w-1 rounded-sm", TREND_BAR[trend])}
          style={{ height: `${((value - min) / range) * 100}%`, minHeight: "4px" }}
        />
      ))}
    </div>
  );
}

// Initial of the agency in a quiet square.
function AgencyMark({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-9 shrink-0 items-center justify-center rounded-md border border-divider bg-canvas font-serif text-[15px] text-ink",
        className
      )}
    >
      {name.charAt(0)}
    </span>
  );
}

// Page-shaped skeleton for the first load.
function LoadingSkeleton() {
  return (
    <div className="flex flex-col gap-[22px]" aria-busy="true">
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-[repeat(auto-fit,minmax(min(100%,190px),1fr))] sm:gap-3.5">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-[92px] animate-pulse rounded-lg bg-divider sm:h-[122px]" />
        ))}
      </div>
      <div className="h-[42px] animate-pulse rounded-md bg-divider" />
      <div className="grid grid-cols-1 gap-[22px] lg:grid-cols-3">
        <div className="h-96 animate-pulse rounded-lg bg-divider lg:col-span-2" />
        <div className="h-96 animate-pulse rounded-lg bg-divider" />
      </div>
      <span className="sr-only">Loading agencies</span>
    </div>
  );
}

export default function DCAPerformancePage() {
  // Backend data integration
  const { data, isLoading: isDataLoading, error: dataError, refresh: refreshData } = useAppData();
  // Managing agencies (reallocating, targets, pausing, flagging, deadlines)
  // is an enterprise-admin action; DCA managers see their own figures only.
  const { isAdmin } = useAuth();

  // Loading State
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [lastRefresh, setLastRefresh] = useState<Date>(new Date());

  // Data State
  const [dcas, setDcas] = useState<DCA[]>(initialDCAs);
  const [funnelStages, setFunnelStages] = useState<FunnelStage[]>(initialFunnelStages);
  const [activityLog, setActivityLog] = useState<ActivityLog[]>([]);

  // Compute funnel stages from cases
  useEffect(() => {
    if (data?.cases && data.cases.length > 0) {
      const cases = data.cases;
      
      // Group by aging days to create funnel stages
      const early = cases.filter(c => c.agingDays <= 30);
      const intensive = cases.filter(c => c.agingDays > 30 && c.agingDays <= 60);
      const legal = cases.filter(c => c.agingDays > 60 && c.agingDays <= 90);
      const final = cases.filter(c => c.agingDays > 90);
      
      const sumAmount = (arr: typeof cases) => arr.reduce((sum, c) => sum + parseFloat(c.overdueAmount), 0);
      const countResolved = (arr: typeof cases) => arr.filter(c => c.status === "resolved").length;
      
      const computedFunnel: FunnelStage[] = [
        { id: "1", stage: "Stage 1", name: "Early Recovery (0-30 days)", cases: early.length, recovered: countResolved(early), value: formatInr(sumAmount(early)), valueNum: sumAmount(early), importance: "healthy" as const },
        { id: "2", stage: "Stage 2", name: "Intensive Recovery (31-60 days)", cases: intensive.length, recovered: countResolved(intensive), value: formatInr(sumAmount(intensive)), valueNum: sumAmount(intensive), importance: "attention" as const },
        { id: "3", stage: "Stage 3", name: "Legal Recovery (61-90 days)", cases: legal.length, recovered: countResolved(legal), value: formatInr(sumAmount(legal)), valueNum: sumAmount(legal), importance: "warning" as const },
        { id: "4", stage: "Stage 4", name: "Final Recovery (90+ days)", cases: final.length, recovered: countResolved(final), value: formatInr(sumAmount(final)), valueNum: sumAmount(final), importance: "critical" as const },
      ];
      
      setFunnelStages(computedFunnel);
    }
  }, [data?.cases]);

  // Compute priority cases from backend
  const priorityCases = useMemo(() => {
    if (!data?.cases) return initialPriorityCases;
    return data.cases
      .filter(c => c.priority === "critical" || c.priority === "high")
      .slice(0, 10)
      .map(c => ({
        id: c.caseNumber,
        debtor: c.customer?.name || "Unknown",
        amount: parseFloat(c.overdueAmount),
        type: parseFloat(c.overdueAmount) > 50000 ? "commercial" : "consumer",
        priority: c.priority.toLowerCase(),
      }));
  }, [data?.cases]);

  // Scorecards (GET /api/dca-agencies/scorecards): admin, every agency;
  // DCA manager, its own.
  const [scorecards, setScorecards] = useState<Scorecard[]>([]);
  const [scorecardsError, setScorecardsError] = useState<string | null>(null);
  const loadScorecards = useCallback(async () => {
    const result = await governanceApi.scorecards();
    if (result.ok) {
      setScorecards(result.data.scorecards);
      setScorecardsError(null);
    } else setScorecardsError(result.error);
  }, []);
  useEffect(() => {
    loadScorecards();
  }, [loadScorecards]);

  // Transform backend data when available
  useEffect(() => {
    if (data?.dcaPerformance && data.dcaPerformance.length > 0) {
      const transformedDcas: DCA[] = data.dcaPerformance.map((d, index) => ({
        id: d.agency.id.toString(),
        name: d.agency.agencyName,
        email: d.agency.contactEmail || "",
        phone: d.agency.contactPhone || "",
        totalCases: d.totalCases,
        activeCases: d.activeCases,
        recovered: d.resolvedCases,
        recoveryRate: d.recoveryRate,
        slaCompliance: d.slaCompliance,
        avgResolutionDays: d.avgResolutionDays,
        totalRecovered: d.totalRecovered,
        trend: d.trend,
        rank: d.rank,
        importance: d.recoveryRate > 80 ? "healthy" as const : d.recoveryRate > 60 ? "attention" as const : d.recoveryRate > 40 ? "warning" as const : "critical" as const,
        status: d.agency.status === "active" ? "active" as const : d.agency.status === "flagged" ? "flagged" as const : "paused" as const,
        specialization: (d.agency.specialization?.toLowerCase() || "both") as "commercial" | "consumer" | "both",
        performanceTarget: parseFloat(d.agency.performanceTarget || "80"),
        notes: d.agency.notes || "",
        joinedDate: d.agency.joinedDate || d.agency.createdAt,
        isFlagged: d.agency.status === "flagged",
        flagReason: d.agency.status === "flagged" ? "Under review" : undefined,
        priorityCases: [],
        monthlyTrend: (scorecards.find((c) => c.agency.id === d.agency.id)?.months ?? [])
          .flatMap((m) => (m.recoveryRate === null ? [] : [m.recoveryRate])),
      }));
      setDcas(transformedDcas);
    }
  }, [data?.dcaPerformance, scorecards]);

  // Filter State
  const [searchQuery, setSearchQuery] = useState("");
  const [tierFilter, setTierFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [specializationFilter, setSpecializationFilter] = useState<string>("all");

  // Sort State
  const [sortField, setSortField] = useState<keyof DCA>("rank");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc");

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 5;

  // Selection State
  const [selectedDCAs, setSelectedDCAs] = useState<string[]>([]);
  const [selectAll, setSelectAll] = useState(false);

  // View State
  const [viewMode, setViewMode] = useState<"table" | "grid">("table");
  // Phones always get the card view.
  const isPhone = useIsPhone();
  const [compactMode, setCompactMode] = useState(false);

  // Dialog State
  const [selectedDCA, setSelectedDCA] = useState<DCA | null>(null);
  const [showDCADetails, setShowDCADetails] = useState(false);
  const [showTargetDialog, setShowTargetDialog] = useState(false);
  const [showFlagDialog, setShowFlagDialog] = useState(false);
  const [showCompareDialog, setShowCompareDialog] = useState(false);
  const [showExportDialog, setShowExportDialog] = useState(false);
  const [showHistorySheet, setShowHistorySheet] = useState(false);
  const [showFunnelDetailDialog, setShowFunnelDetailDialog] = useState(false);
  const [showLeaderboardSheet, setShowLeaderboardSheet] = useState(false);
  const [showWorkloadDialog, setShowWorkloadDialog] = useState(false);
  const [showCardDrillDown, setShowCardDrillDown] = useState<string | null>(null);

  // Form State
  const [newTarget, setNewTarget] = useState("");
  const [flagReason, setFlagReason] = useState("");
  const [compareDCAs, setCompareDCAs] = useState<string[]>([]);
  const [selectedFunnelStage, setSelectedFunnelStage] = useState<FunnelStage | null>(null);

  // Auto-refresh effect
  useEffect(() => {
    if (!autoRefresh) return;
    const interval = setInterval(() => {
      handleRefresh();
    }, 30000);
    return () => clearInterval(interval);
  }, [autoRefresh]);

  // Add activity log entry
  const addActivity = useCallback((action: string, dcaId: string, dcaName: string) => {
    const newActivity: ActivityLog = {
      id: Date.now().toString(),
      action,
      dcaId,
      dcaName,
      user: "Current User",
      timestamp: new Date().toISOString(),
    };
    setActivityLog((prev) => [newActivity, ...prev].slice(0, 100));
  }, []);

  // Refresh handler
  const handleRefresh = useCallback(() => {
    setIsRefreshing(true);
    refreshData(); // Refresh backend data
    loadScorecards();
    setTimeout(() => {
      setLastRefresh(new Date());
      setIsRefreshing(false);
      toast.success("Data refreshed successfully");
    }, 1000);
  }, [refreshData]);

  // Sort handler
  const handleSort = (field: keyof DCA) => {
    if (sortField === field) {
      setSortDirection(sortDirection === "asc" ? "desc" : "asc");
    } else {
      setSortField(field);
      setSortDirection("asc");
    }
  };

  // Filter DCAs
  const filteredDCAs = dcas.filter((dca) => {
    const matchesSearch =
      searchQuery === "" ||
      dca.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      dca.email.toLowerCase().includes(searchQuery.toLowerCase());
    
    const matchesTier = tierFilter === "all" || 
      (tierFilter === "top" && dca.recoveryRate >= 80) ||
      (tierFilter === "average" && dca.recoveryRate >= 70 && dca.recoveryRate < 80) ||
      (tierFilter === "underperformer" && dca.recoveryRate < 70);
    
    const matchesStatus = statusFilter === "all" || dca.status === statusFilter;
    const matchesSpec = specializationFilter === "all" || dca.specialization === specializationFilter;

    return matchesSearch && matchesTier && matchesStatus && matchesSpec;
  });

  // Sort DCAs
  const sortedDCAs = [...filteredDCAs].sort((a, b) => {
    const aVal = a[sortField];
    const bVal = b[sortField];
    const modifier = sortDirection === "asc" ? 1 : -1;

    if (typeof aVal === "number" && typeof bVal === "number") {
      return (aVal - bVal) * modifier;
    }
    if (typeof aVal === "string" && typeof bVal === "string") {
      return aVal.localeCompare(bVal) * modifier;
    }
    return 0;
  });

  // Pagination
  const totalPages = Math.ceil(sortedDCAs.length / itemsPerPage);
  const paginatedDCAs = sortedDCAs.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );

  // Selection handlers
  const handleSelectDCA = (dcaId: string) => {
    setSelectedDCAs((prev) =>
      prev.includes(dcaId) ? prev.filter((id) => id !== dcaId) : [...prev, dcaId]
    );
  };

  const handleSelectAll = () => {
    if (selectAll) {
      setSelectedDCAs([]);
    } else {
      setSelectedDCAs(paginatedDCAs.map((d) => d.id));
    }
    setSelectAll(!selectAll);
  };

  // Action handlers
  const handleViewDetails = (dca: DCA) => {
    setSelectedDCA(dca);
    setShowDCADetails(true);
  };

  // Agency changes go through PATCH /api/dca-agencies/:id (audited), then
  // the figures are reloaded.
  const updateAgency = async (
    dca: DCA,
    body: Parameters<typeof governanceApi.updateAgency>[1],
    done: string
  ) => {
    const result = await governanceApi.updateAgency(dca.id, body);
    if (!result.ok) {
      toast.error(`${dca.name}: not changed`, { description: result.error });
      return false;
    }
    addActivity(done, dca.id, dca.name);
    toast.success(`${dca.name}: ${done.toLowerCase()}`);
    refreshData();
    loadScorecards();
    return true;
  };

  const handleSetTarget = async () => {
    if (!selectedDCA || !newTarget) return;
    await updateAgency(selectedDCA, { performanceTarget: Number(newTarget) }, `Performance target set to ${newTarget}%`);
    setShowTargetDialog(false);
    setNewTarget("");
    setSelectedDCA(null);
  };

  // Flagging stops auto-allocation; the reason is kept in the agency notes.
  const handleFlag = async () => {
    if (!selectedDCA || !flagReason) return;
    const notes = [selectedDCA.notes, `${new Date().toISOString().slice(0, 10)} flagged: ${flagReason}`].filter(Boolean).join("\n");
    await updateAgency(selectedDCA, { status: "flagged", notes }, "Flagged for review");
    setShowFlagDialog(false);
    setFlagReason("");
    setSelectedDCA(null);
  };

  const handlePauseResume = (dca: DCA) =>
    updateAgency(
      dca,
      { status: dca.status === "active" ? "paused" : "active" },
      dca.status === "active" ? "Paused (no new allocations)" : "Resumed"
    );

  const handleExport = () => {
    const dataToExport = selectedDCAs.length > 0 
      ? dcas.filter(d => selectedDCAs.includes(d.id))
      : filteredDCAs;

    const headers = ["Name", "Recovery Rate", "SLA Compliance", "Active Cases", "Total Recovered (INR)", "Status", "Specialization"];
    const csvContent = [
      headers.join(","),
      ...dataToExport.map(d =>
        [d.name, formatPercent(d.recoveryRate), formatPercent(d.slaCompliance), d.activeCases, d.totalRecovered.toFixed(2), d.status, d.specialization].join(",")
      ),
    ].join("\n");

    const blob = new Blob([csvContent], { type: "text/csv" });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `dca-performance-${new Date().toISOString().split("T")[0]}.csv`;
    a.click();
    window.URL.revokeObjectURL(url);

    addActivity(`Exported ${dataToExport.length} DCAs to CSV`, "system", "System");
    toast.success(`Exported ${dataToExport.length} DCAs`);
    setShowExportDialog(false);
  };

  const handlePrint = () => {
    window.print();
    toast.success("Print dialog opened");
  };

  const clearFilters = () => {
    setSearchQuery("");
    setTierFilter("all");
    setStatusFilter("all");
    setSpecializationFilter("all");
    setCurrentPage(1);
  };

  // Statistics
  const stats = {
    totalDCAs: dcas.length,
    activeDCAs: dcas.filter(d => d.status === "active").length,
    avgRecoveryRate: dcas.length ? round1(dcas.reduce((sum, d) => sum + d.recoveryRate, 0) / dcas.length) : null,
    totalRecovered: dcas.reduce((sum, d) => sum + d.totalRecovered, 0),
    avgSLA: dcas.length ? round1(dcas.reduce((sum, d) => sum + d.slaCompliance, 0) / dcas.length) : null,
    criticalCount: dcas.filter(d => d.importance === "critical").length,
    warningCount: dcas.filter(d => d.importance === "warning").length,
    topPerformers: dcas.filter(d => d.recoveryRate >= 80).length,
    underperformers: dcas.filter(d => d.recoveryRate < 70).length,
  };

  // Get best DCA for case type
  const getBestForType = (type: "commercial" | "consumer") => {
    return dcas
      .filter(d => d.specialization === type || d.specialization === "both")
      .sort((a, b) => b.recoveryRate - a.recoveryRate)[0];
  };

  // Efficiency score calculation
  const getEfficiencyScore = (dca: DCA) => {
    const recoveryWeight = 0.4;
    const slaWeight = 0.3;
    const speedWeight = 0.3;
    const speedScore = Math.max(0, 100 - (dca.avgResolutionDays - 25) * 2);
    return Math.round(dca.recoveryRate * recoveryWeight + dca.slaCompliance * slaWeight + speedScore * speedWeight);
  };

  // First load (no data yet) shows skeletons; a failed first load shows Retry.
  const firstLoad = !data && isDataLoading;
  const loadFailed = !data && !isDataLoading && Boolean(dataError);
  const hasFilters = tierFilter !== "all" || statusFilter !== "all" || specializationFilter !== "all" || searchQuery !== "";
  const belowTarget = stats.warningCount + stats.criticalCount;
  const totalActive = dcas.reduce((sum, d) => sum + d.activeCases, 0);
  const byRecovery = [...dcas].sort((a, b) => b.recoveryRate - a.recoveryRate);
  const bestCommercial = getBestForType("commercial");
  const bestConsumer = getBestForType("consumer");

  const sortHead = (field: keyof DCA, label: string, align: "left" | "center" = "left") => (
    <TableHead
      className={align === "center" ? "text-center" : undefined}
      aria-sort={sortField === field ? (sortDirection === "asc" ? "ascending" : "descending") : undefined}
    >
      <button
        type="button"
        className="eyebrow inline-flex min-h-8 items-center gap-1 hover:text-ink"
        onClick={() => handleSort(field)}
      >
        {label}
        {sortField === field &&
          (sortDirection === "asc" ? <ChevronUp className="size-3.5" aria-hidden="true" /> : <ChevronDown className="size-3.5" aria-hidden="true" />)}
      </button>
    </TableHead>
  );

  const filterChip = (label: string, onClear: () => void) => (
    <button
      type="button"
      onClick={onClear}
      className="inline-flex min-h-8 items-center gap-1 rounded-sm border border-control-border bg-panel px-2 text-xs text-ink hover:bg-accent"
    >
      {label}
      <X className="size-3" aria-label="Remove filter" />
    </button>
  );

  const statusTags = (dca: DCA) => (
    <>
      {dca.status === "paused" && <Tag tone="neutral">Paused</Tag>}
      {dca.status === "flagged" && <Tag tone="danger">Flagged</Tag>}
    </>
  );

  const tiles = [
    { key: "dcas", label: "Agencies", value: String(stats.totalDCAs), note: `${stats.activeDCAs} active` },
    { key: "recovery", label: "Average recovery rate", value: formatPercent(stats.avgRecoveryRate), note: `${stats.topPerformers} at 80% or more` },
    { key: "recovered", label: "Total recovered", value: formatInr(stats.totalRecovered), note: "Across all agencies" },
    {
      key: "sla",
      label: "Average SLA compliance",
      value: formatPercent(stats.avgSLA),
      note: belowTarget > 0 ? `${belowTarget} agencies below target` : "No agency below target",
      tone: belowTarget > 0 ? ("negative" as const) : undefined,
    },
  ];

  const drillTitle: Record<string, string> = {
    dcas: "Agency breakdown",
    recovery: "Recovery rate by agency",
    recovered: "Amount recovered by agency",
    sla: "SLA compliance by agency",
  };

  return (
    <DashboardLayout>
      <div className="flex flex-col gap-[22px]">
        <PageHeader
          eyebrow="Agency performance"
          title="Agencies"
          description={`Comparative analysis · updated ${lastRefresh.toLocaleTimeString()}`}
          actions={
            <>
              <Button variant="outline" className="max-sm:hidden" onClick={() => setAutoRefresh(!autoRefresh)} aria-pressed={autoRefresh}>
                {autoRefresh ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
                {autoRefresh ? "Auto-refresh on" : "Auto-refresh"}
              </Button>
              <Button variant="outline" onClick={handleRefresh} disabled={isRefreshing}>
                <RefreshCw className={cn(isRefreshing && "animate-spin")} aria-hidden="true" />
                Refresh
              </Button>
              <Button variant="outline" onClick={() => setShowLeaderboardSheet(true)}>
                <Trophy aria-hidden="true" />
                Leaderboard
              </Button>
              <Button variant="outline" className="max-sm:hidden" onClick={() => setShowHistorySheet(true)}>
                <History aria-hidden="true" />
                History
              </Button>
              <Button variant="outline" className="max-sm:hidden" onClick={() => setShowExportDialog(true)}>
                <Download aria-hidden="true" />
                Export
              </Button>
              <Button variant="outline" size="icon" className="max-sm:hidden" onClick={handlePrint} aria-label="Print">
                <Printer aria-hidden="true" />
              </Button>
              <MoreMenu
                items={[
                  { label: autoRefresh ? "Turn auto-refresh off" : "Turn auto-refresh on", onSelect: () => setAutoRefresh(!autoRefresh) },
                  { label: "History", onSelect: () => setShowHistorySheet(true) },
                  { label: "Export", onSelect: () => setShowExportDialog(true) },
                  { label: "Print", onSelect: handlePrint },
                ]}
              />
            </>
          }
        />

        {loadFailed && (
          <ErrorState message={`Agency figures could not be loaded. ${dataError}`} onRetry={() => refreshData()} />
        )}

        {firstLoad ? (
          <LoadingSkeleton />
        ) : !loadFailed && (
          <>
            {/* Key figures: click for the breakdown */}
            <section aria-label="Key figures" className="grid grid-cols-2 gap-2.5 sm:grid-cols-[repeat(auto-fit,minmax(min(100%,190px),1fr))] sm:gap-3.5">
              {tiles.map((tile) => (
                <button
                  key={tile.key}
                  type="button"
                  onClick={() => setShowCardDrillDown(tile.key)}
                  className="rounded-lg text-left [&>div]:h-full [&>div]:transition-colors hover:[&>div]:border-gold"
                >
                  <KpiTile label={tile.label} value={tile.value} note={tile.note} tone={tile.tone} />
                </button>
              ))}
            </section>

            {/* Filters */}
            <div className="grid grid-cols-2 gap-2.5 sm:flex sm:flex-wrap sm:items-center">
              <div className="relative col-span-2 min-w-[220px] flex-[1_1_260px] max-sm:min-w-0">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input
                  placeholder="Search agencies by name or email"
                  aria-label="Search agencies"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-9"
                />
              </div>
              <Select value={tierFilter} onValueChange={setTierFilter}>
                <SelectTrigger className="w-full sm:w-[190px]" aria-label="Performance">
                  <SelectValue placeholder="Performance" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All tiers</SelectItem>
                  <SelectItem value="top">Top performers (80% or more)</SelectItem>
                  <SelectItem value="average">Average (70–79%)</SelectItem>
                  <SelectItem value="underperformer">Underperformers (below 70%)</SelectItem>
                </SelectContent>
              </Select>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="w-full sm:w-[140px]" aria-label="Status">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All statuses</SelectItem>
                  <SelectItem value="active">Active</SelectItem>
                  <SelectItem value="paused">Paused</SelectItem>
                  <SelectItem value="flagged">Flagged</SelectItem>
                </SelectContent>
              </Select>
              <Select value={specializationFilter} onValueChange={setSpecializationFilter}>
                <SelectTrigger className="w-full sm:w-[150px]" aria-label="Case type">
                  <SelectValue placeholder="Case type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All case types</SelectItem>
                  <SelectItem value="commercial">Commercial</SelectItem>
                  <SelectItem value="consumer">Consumer</SelectItem>
                  <SelectItem value="both">Both</SelectItem>
                </SelectContent>
              </Select>
              <div className="flex items-center rounded-md bg-segment p-1 max-sm:hidden" role="group" aria-label="View">
                <Button
                  variant="ghost"
                  size="icon"
                  className={cn("size-9", viewMode === "table" && "bg-panel")}
                  onClick={() => setViewMode("table")}
                  aria-pressed={viewMode === "table"}
                  aria-label="Table view"
                >
                  <LayoutList aria-hidden="true" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className={cn("size-9", viewMode === "grid" && "bg-panel")}
                  onClick={() => setViewMode("grid")}
                  aria-pressed={viewMode === "grid"}
                  aria-label="Card view"
                >
                  <LayoutGrid aria-hidden="true" />
                </Button>
              </div>
              <Button variant="outline" className="max-sm:hidden" onClick={() => setCompactMode(!compactMode)} aria-pressed={compactMode}>
                Compact
              </Button>
              {hasFilters && (
                <Button variant="ghost" onClick={clearFilters}>
                  Clear filters
                </Button>
              )}
            </div>

            {hasFilters && (
              <div className="-mt-2 flex flex-wrap gap-2">
                {searchQuery && filterChip(`Search: ${searchQuery}`, () => setSearchQuery(""))}
                {tierFilter !== "all" && filterChip(`Tier: ${tierFilter}`, () => setTierFilter("all"))}
                {statusFilter !== "all" && filterChip(`Status: ${statusFilter}`, () => setStatusFilter("all"))}
                {specializationFilter !== "all" && filterChip(`Type: ${specializationFilter}`, () => setSpecializationFilter("all"))}
              </div>
            )}

            {/* Bulk actions */}
            {selectedDCAs.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-rec-border bg-rec-bg px-[18px] py-3 text-sm text-rec-fg">
                <span className="font-medium">
                  {selectedDCAs.length} agency(s) selected
                  {(selectedDCAs.length < 2 || selectedDCAs.length > 3) && (
                    <span className="font-normal"> · select 2 or 3 to compare</span>
                  )}
                </span>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setCompareDCAs(selectedDCAs.slice(0, 3));
                      setShowCompareDialog(true);
                    }}
                    disabled={selectedDCAs.length < 2 || selectedDCAs.length > 3}
                  >
                    Compare
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setShowExportDialog(true)}>
                    Export selected
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => { setSelectedDCAs([]); setSelectAll(false); }}>
                    Clear selection
                  </Button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-[22px] lg:grid-cols-[minmax(0,1fr)_300px] 2xl:grid-cols-[minmax(0,1fr)_340px]">
              {/* Agency performance matrix */}
              <Panel
                className="flex flex-col"
                title="Agency performance matrix"
                description="Last 30 days"
                action={stats.criticalCount > 0 ? <Tag tone="danger">{stats.criticalCount} critical</Tag> : undefined}
                divided
              >
                {paginatedDCAs.length === 0 ? (
                  <div className="p-5">
                    <EmptyState
                      action={
                        hasFilters ? (
                          <Button variant="outline" onClick={clearFilters}>
                            Clear filters
                          </Button>
                        ) : undefined
                      }
                    >
                      {hasFilters ? "No agencies match these filters." : "No agencies yet."}
                    </EmptyState>
                  </div>
                ) : viewMode === "table" && !isPhone ? (
                  <>
                    <Table>
                      <TableHeader>
                        <TableRow className="hover:bg-transparent">
                          <TableHead className="w-10 pl-5">
                            <Checkbox checked={selectAll} onCheckedChange={handleSelectAll} aria-label="Select all on this page" />
                          </TableHead>
                          {sortHead("name", "Agency")}
                          {sortHead("recoveryRate", "Recovery", "center")}
                          <TableHead className="text-center">SLA</TableHead>
                          <TableHead className="text-center">Efficiency</TableHead>
                          <TableHead className="text-center">Trend</TableHead>
                          <TableHead className="pr-5 text-right"><span className="sr-only">Actions</span></TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {paginatedDCAs.map((dca) => {
                          const health = IMPORTANCE[dca.importance];
                          const efficiencyScore = getEfficiencyScore(dca);
                          const pad = compactMode ? "py-2" : "py-3.5";

                          return (
                            <TableRow
                              key={dca.id}
                              data-state={selectedDCAs.includes(dca.id) ? "selected" : undefined}
                            >
                              <TableCell className={cn("pl-5", pad)}>
                                <Checkbox
                                  checked={selectedDCAs.includes(dca.id)}
                                  onCheckedChange={() => handleSelectDCA(dca.id)}
                                  aria-label={`Select ${dca.name}`}
                                />
                              </TableCell>
                              <TableCell className={cn("w-full max-w-0", pad)}>
                                <button
                                  type="button"
                                  data-agency-row="true"
                                  className="flex min-h-9 w-full items-center gap-3 text-left"
                                  onClick={() => handleViewDetails(dca)}
                                >
                                  {!compactMode && <AgencyMark name={dca.name} />}
                                  <span className="min-w-0 flex-1">
                                    <span className="flex min-w-0 items-center gap-1.5">
                                      <StatusDot tone={health.tone} className="min-w-0">
                                        <span className="truncate font-medium text-ink hover:underline" title={dca.name}>{dca.name}</span>
                                      </StatusDot>
                                      {statusTags(dca)}
                                    </span>
                                    {!compactMode && (
                                      <span
                                        className="block truncate text-xs text-muted-foreground"
                                        title={`${health.label} · ${dca.activeCases} active · ${formatInr(dca.totalRecovered)} recovered`}
                                      >
                                        {health.label} · {dca.activeCases} active · {formatInr(dca.totalRecovered)} recovered
                                      </span>
                                    )}
                                  </span>
                                </button>
                              </TableCell>
                              <TableCell className={cn("text-center", pad)}>
                                <div className="mx-auto flex w-20 flex-col items-center gap-1">
                                  <span className={cn("text-sm font-medium tabular-nums", recoveryText(dca.recoveryRate))}>
                                    {formatPercent(dca.recoveryRate)}
                                  </span>
                                  {!compactMode && <Bar percent={dca.recoveryRate} height={5} />}
                                </div>
                              </TableCell>
                              <TableCell className={cn("text-center", pad)}>
                                <StatusDot tone={slaTone(dca.slaCompliance)} className="tabular-nums">
                                  {formatPercent(dca.slaCompliance)}
                                </StatusDot>
                              </TableCell>
                              <TableCell className={cn("text-center", pad)}>
                                <Tag tone={efficiencyTone(efficiencyScore)} className="tabular-nums">{efficiencyScore}</Tag>
                              </TableCell>
                              <TableCell className={cn("text-center", pad)}>
                                <div className="flex justify-center">
                                  <Sparkline data={dca.monthlyTrend} trend={dca.trend} />
                                </div>
                              </TableCell>
                              <TableCell className={cn("pr-5 text-right", pad)}>
                                <DropdownMenu>
                                  <DropdownMenuTrigger asChild>
                                    <Button variant="ghost" size="icon" aria-label={`Actions for ${dca.name}`}>
                                      <MoreVertical aria-hidden="true" />
                                    </Button>
                                  </DropdownMenuTrigger>
                                  <DropdownMenuContent align="end">
                                    <DropdownMenuItem onClick={() => handleViewDetails(dca)}>
                                      <Eye aria-hidden="true" />
                                      View details
                                    </DropdownMenuItem>
                                    {isAdmin && (
                                      <>
                                        <DropdownMenuSeparator />
                                        <DropdownMenuItem onClick={() => {
                                          setSelectedDCA(dca);
                                          setNewTarget(dca.performanceTarget.toString());
                                          setShowTargetDialog(true);
                                        }}>
                                          <Target aria-hidden="true" />
                                          Set target
                                        </DropdownMenuItem>
                                        <DropdownMenuSeparator />
                                        <DropdownMenuItem onClick={() => handlePauseResume(dca)}>
                                          {dca.status !== "active" ? (
                                            <>
                                              <Play aria-hidden="true" />
                                              Resume
                                            </>
                                          ) : (
                                            <>
                                              <Pause aria-hidden="true" />
                                              Pause
                                            </>
                                          )}
                                        </DropdownMenuItem>
                                        <DropdownMenuItem onClick={() => {
                                          setSelectedDCA(dca);
                                          setShowFlagDialog(true);
                                        }}>
                                          <Flag aria-hidden="true" />
                                          Flag for review
                                        </DropdownMenuItem>
                                      </>
                                    )}
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </>
                ) : (
                  /* Card view */
                  <div className="grid grid-cols-1 gap-3 p-5 md:grid-cols-2">
                    {paginatedDCAs.map((dca) => {
                      const health = IMPORTANCE[dca.importance];
                      const efficiencyScore = getEfficiencyScore(dca);
                      const selected = selectedDCAs.includes(dca.id);

                      return (
                        <div
                          key={dca.id}
                          className={cn(
                            "rounded-md border p-4",
                            selected ? "border-gold bg-selected" : "border-divider bg-panel"
                          )}
                        >
                          <div className="flex items-start gap-3">
                            <Checkbox
                              checked={selected}
                              onCheckedChange={() => handleSelectDCA(dca.id)}
                              aria-label={`Select ${dca.name}`}
                              className="mt-2.5"
                            />
                            <button
                              type="button"
                              className="flex min-w-0 flex-1 items-center gap-3 text-left"
                              onClick={() => handleViewDetails(dca)}
                            >
                              <AgencyMark name={dca.name} className="size-10" />
                              <span className="min-w-0">
                                <span className="block truncate font-medium text-ink hover:underline">{dca.name}</span>
                                <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                                  <StatusDot tone={health.tone} className="text-xs">{health.label}</StatusDot>
                                  · {cap(dca.specialization)}
                                  {statusTags(dca)}
                                </span>
                              </span>
                            </button>
                          </div>
                          <dl className="mt-4 grid grid-cols-3 gap-2">
                            {[
                              ["Recovery", formatPercent(dca.recoveryRate), recoveryText(dca.recoveryRate)],
                              ["SLA", formatPercent(dca.slaCompliance), ""],
                              ["Efficiency", String(efficiencyScore), ""],
                            ].map(([label, value, tone]) => (
                              <div key={label} className="rounded-md bg-canvas px-2 py-2 text-center">
                                <dd className={cn("font-serif text-lg tabular-nums", tone)}>{value}</dd>
                                <dt className="text-xs text-muted-foreground">{label}</dt>
                              </div>
                            ))}
                          </dl>
                          <div className="mt-3">
                            <Sparkline data={dca.monthlyTrend} trend={dca.trend} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {paginatedDCAs.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-divider px-[18px] py-3 text-[13px] text-muted-foreground">
                    <span>
                      Showing {(currentPage - 1) * itemsPerPage + 1}–
                      {Math.min(currentPage * itemsPerPage, sortedDCAs.length)} of {sortedDCAs.length}
                    </span>
                    {totalPages > 1 && (
                      <div className="flex items-center gap-1.5">
                        <Button variant="outline" size="sm" disabled={currentPage === 1} onClick={() => setCurrentPage((p) => p - 1)}>
                          Previous
                        </Button>
                        <span className="px-2 tabular-nums">
                          Page {currentPage} of {totalPages}
                        </span>
                        <Button variant="outline" size="sm" disabled={currentPage === totalPages} onClick={() => setCurrentPage((p) => p + 1)}>
                          Next
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </Panel>

              {/* Side column */}
              <div className="flex min-w-0 flex-col gap-[22px] [&>section:last-child]:flex-1">
                <Panel title="Top performers" description="By recovery rate">
                  {byRecovery.length === 0 ? (
                    <EmptyState>No agencies yet.</EmptyState>
                  ) : (
                    <>
                      <ol className="divide-y divide-divider">
                        {byRecovery.slice(0, 3).map((performer, idx) => (
                          <li key={performer.id}>
                            <button
                              type="button"
                              className="flex min-h-11 w-full items-center gap-3 py-2.5 text-left"
                              onClick={() => handleViewDetails(performer)}
                            >
                              <span className={cn("w-6 font-serif text-xl tabular-nums", idx === 0 ? "text-gold-text" : "text-muted-foreground")}>
                                {idx + 1}
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm font-medium hover:underline">{performer.name}</span>
                                <span className="block text-xs text-muted-foreground">{formatInr(performer.totalRecovered)} recovered</span>
                              </span>
                              <span className={cn("font-serif text-lg tabular-nums", recoveryText(performer.recoveryRate))}>
                                {formatPercent(performer.recoveryRate)}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ol>
                      <div className="mt-3 border-t border-divider pt-3">
                        <p className="eyebrow mb-1.5">Best for case type</p>
                        <dl className="space-y-1 text-sm">
                          <div className="flex justify-between gap-2">
                            <dt className="text-muted-foreground">Commercial</dt>
                            <dd className="truncate">{bestCommercial?.name ?? "—"}</dd>
                          </div>
                          <div className="flex justify-between gap-2">
                            <dt className="text-muted-foreground">Consumer</dt>
                            <dd className="truncate">{bestConsumer?.name ?? "—"}</dd>
                          </div>
                        </dl>
                      </div>
                    </>
                  )}
                </Panel>

                {belowTarget > 0 && (
                  <Panel title="Underperforming agencies" description="Recovery rate at or below 60%">
                    <ul className="divide-y divide-divider">
                      {dcas
                        .filter((d) => d.importance === "critical" || d.importance === "warning")
                        .map((dca) => (
                          <li key={dca.id}>
                            <button
                              type="button"
                              className="flex min-h-11 w-full items-center justify-between gap-3 py-2.5 text-left"
                              onClick={() => handleViewDetails(dca)}
                            >
                              <span className="min-w-0">
                                <span className="block truncate text-sm font-medium hover:underline">{dca.name}</span>
                                <span className="block text-xs text-muted-foreground">
                                  {formatPercent(dca.recoveryRate)} recovery · {formatPercent(dca.slaCompliance)} SLA
                                </span>
                              </span>
                              <Tag tone={IMPORTANCE[dca.importance].tone}>{IMPORTANCE[dca.importance].label}</Tag>
                            </button>
                          </li>
                        ))}
                    </ul>
                    <Button variant="outline" className="mt-3 w-full" onClick={() => setShowWorkloadDialog(true)}>
                      View workload balance
                    </Button>
                  </Panel>
                )}
              </div>
            </div>

            {/* Recovery funnel */}
            <Panel
              title="Recovery funnel by stage"
              description="Open cases by age, with the share already recovered"
            >
              {funnelStages.length === 0 ? (
                <EmptyState>No cases yet.</EmptyState>
              ) : (
                <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,200px),1fr))] gap-3">
                  {funnelStages.map((stage, idx) => {
                    const rate = stage.cases ? (stage.recovered / stage.cases) * 100 : 0;
                    const prevStage = idx > 0 ? funnelStages[idx - 1] : null;
                    const conversionRate = prevStage ? (prevStage.cases ? (stage.cases / prevStage.cases) * 100 : null) : null;

                    return (
                      <button
                        key={stage.id}
                        type="button"
                        className="rounded-md border border-divider bg-canvas p-4 text-left transition-colors hover:border-gold"
                        onClick={() => {
                          setSelectedFunnelStage(stage);
                          setShowFunnelDetailDialog(true);
                        }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <StatusDot tone={IMPORTANCE[stage.importance].tone}>
                            <span className="eyebrow">{stage.stage}</span>
                          </StatusDot>
                          {conversionRate !== null && (
                            <span className="text-xs text-muted-foreground tabular-nums">
                              {formatPercent(conversionRate)} of previous
                            </span>
                          )}
                        </div>
                        <p className="mt-2 text-sm font-medium text-ink">{stage.name}</p>
                        <dl className="mt-3 space-y-1.5 text-[13px]">
                          <div className="flex justify-between"><dt className="text-muted-foreground">Active</dt><dd className="tabular-nums">{stage.cases}</dd></div>
                          <div className="flex justify-between"><dt className="text-muted-foreground">Recovered</dt><dd className="tabular-nums">{stage.recovered}</dd></div>
                          <div className="flex justify-between"><dt className="text-muted-foreground">Value</dt><dd className="tabular-nums">{stage.value}</dd></div>
                        </dl>
                        <div className="mt-3 border-t border-divider pt-3">
                          <Bar percent={rate} label={`${rate.toFixed(1)}% recovered`} />
                          <p className={cn("mt-1 text-xs tabular-nums", recoveryText(rate))}>{rate.toFixed(1)}% recovered</p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </Panel>
          </>
        )}

        {/* Agency details sheet */}
        <Sheet open={showDCADetails} onOpenChange={setShowDCADetails}>
          <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
            <SheetHeader className="px-5 pt-5">
              <SheetTitle>{selectedDCA?.name ?? "Agency"}</SheetTitle>
              <SheetDescription>Agency profile and performance</SheetDescription>
            </SheetHeader>
            {selectedDCA && (
              <div className="space-y-5 px-5 pb-6">
                <div className="flex flex-wrap items-center gap-2">
                  <Tag tone={IMPORTANCE[selectedDCA.importance].tone}>{IMPORTANCE[selectedDCA.importance].label}</Tag>
                  <Tag tone={selectedDCA.status === "flagged" ? "danger" : "neutral"}>{cap(selectedDCA.status)}</Tag>
                  <Tag tone="neutral">{cap(selectedDCA.specialization)}</Tag>
                </div>

                <dl className="grid grid-cols-2 gap-3">
                  <div className="rounded-md bg-canvas px-4 py-3">
                    <dt className="text-xs text-muted-foreground">Recovery rate</dt>
                    <dd className={cn("font-serif text-2xl tabular-nums", recoveryText(selectedDCA.recoveryRate))}>
                      {formatPercent(selectedDCA.recoveryRate)}
                    </dd>
                    <dd className="text-xs text-muted-foreground">Target {formatPercent(selectedDCA.performanceTarget)}</dd>
                  </div>
                  <div className="rounded-md bg-canvas px-4 py-3">
                    <dt className="text-xs text-muted-foreground">SLA compliance</dt>
                    <dd className="font-serif text-2xl tabular-nums">{formatPercent(selectedDCA.slaCompliance)}</dd>
                  </div>
                  <div className="rounded-md bg-canvas px-4 py-3">
                    <dt className="text-xs text-muted-foreground">Active cases</dt>
                    <dd className="font-serif text-2xl tabular-nums">{selectedDCA.activeCases}</dd>
                  </div>
                  <div className="rounded-md bg-canvas px-4 py-3">
                    <dt className="text-xs text-muted-foreground">Total recovered</dt>
                    <dd className="font-serif text-2xl tabular-nums">{formatInr(selectedDCA.totalRecovered)}</dd>
                  </div>
                </dl>

                {(() => {
                  const agency = data?.dcaAgencies.find((a) => a.id === selectedDCA.id);
                  if (!agency) return null;
                  const openCases = (data?.cases ?? []).filter(
                    (c) => c.dcaAgencyId === agency.id && isOpenStatus(c.status)
                  ).length;
                  return (
                    <div className="border-t border-divider pt-4">
                      <h3 className="eyebrow mb-2.5">Allocation settings</h3>
                      <AllocationSettings agency={agency} openCases={openCases} canEdit={isAdmin} onSaved={refreshData} />
                    </div>
                  );
                })()}

                <div className="border-t border-divider pt-4">
                  <h3 className="eyebrow mb-2.5">Recovery rate by month (last 12 months)</h3>
                  <Sparkline data={selectedDCA.monthlyTrend} trend={selectedDCA.trend} className="h-16" />
                </div>

                {scorecardsError ? (
                  <div className="border-t border-divider pt-4">
                    <ErrorState message={`The scorecard could not be loaded. ${scorecardsError}`} onRetry={() => void loadScorecards()} />
                  </div>
                ) : (() => {
                  const card = scorecards.find((c) => c.agency.id === selectedDCA.id);
                  if (!card) return null;
                  const pct = formatPercent;
                  const rows: [string, string][] = [
                    [`SLA compliance (last ${card.windowDays} days)`, `${pct(card.recent.slaCompliance)} of ${card.recent.slaCasesDue} due`],
                    ["Median time to first contact", card.recent.medianFirstContactHours === null ? "—" : `${card.recent.medianFirstContactHours} h`],
                    [`Escalation rate (last ${card.windowDays} days)`, pct(card.recent.escalationRate)],
                    ["Recovery rate (12 months)", `${pct(card.lastYear.recoveryRate)} (target ${pct(card.agency.performanceTarget)})`],
                    ["Average days to resolve (12 months)", card.lastYear.avgResolutionDays === null ? "—" : String(card.lastYear.avgResolutionDays)],
                    ["Cost of collection (12 months)", `${pct(card.lastYear.costPercent)} of ${formatInr(card.lastYear.totalRecovered)} recovered`],
                    ["Capacity used", `${card.openCases} of ${card.agency.maxActiveCases} open cases (${pct(card.capacityUsed)})`],
                  ];
                  return (
                    <div className="border-t border-divider pt-4">
                      <div className="mb-2.5 flex items-center gap-2">
                        <h3 className="eyebrow">Scorecard</h3>
                        {card.targetMet !== null && (
                          <Tag tone={card.targetMet ? "success" : "danger"}>
                            {card.targetMet ? "Target met" : "Below target"}
                          </Tag>
                        )}
                      </div>
                      <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                        {rows.map(([k, v]) => (
                          <div key={k}>
                            <dt className="text-xs text-muted-foreground">{k}</dt>
                            <dd className="tabular-nums">{v}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  );
                })()}

                <div className="border-t border-divider pt-4">
                  <h3 className="eyebrow mb-2.5">Contact</h3>
                  <div className="space-y-1.5 text-sm">
                    <p className="flex items-center gap-2">
                      <Mail className="size-4 text-muted-foreground" aria-hidden="true" />
                      {selectedDCA.email ? (
                        <a href={`mailto:${selectedDCA.email}`} className="break-all text-gold-text hover:underline">{selectedDCA.email}</a>
                      ) : "–"}
                    </p>
                    <p className="flex items-center gap-2">
                      <Phone className="size-4 text-muted-foreground" aria-hidden="true" />
                      {selectedDCA.phone ? (
                        <a href={`tel:${selectedDCA.phone}`} className="text-gold-text hover:underline">{selectedDCA.phone}</a>
                      ) : "–"}
                    </p>
                  </div>
                </div>

                <div className="border-t border-divider pt-4">
                  <h3 className="eyebrow mb-2.5">Notes</h3>
                  <p className="text-sm whitespace-pre-wrap">{selectedDCA.notes || "No notes."}</p>
                </div>

                {isAdmin && (
                  <div className="flex flex-wrap gap-2 border-t border-divider pt-4">
                    <Button variant="outline" onClick={() => {
                      setShowDCADetails(false);
                      setNewTarget(selectedDCA.performanceTarget.toString());
                      setShowTargetDialog(true);
                    }}>
                      Set target
                    </Button>
                  </div>
                )}
              </div>
            )}
          </SheetContent>
        </Sheet>

        {/* Set target dialog */}
        <Dialog open={showTargetDialog} onOpenChange={setShowTargetDialog}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Set performance target</DialogTitle>
              <DialogDescription>
                Recovery rate target for {selectedDCA?.name}.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <label htmlFor="agency-target" className="text-sm font-medium">Target recovery rate (%)</label>
              <Input
                id="agency-target"
                type="number"
                placeholder="Target percentage"
                value={newTarget}
                onChange={(e) => setNewTarget(e.target.value)}
                min={0}
                max={100}
              />
              <p className="text-xs text-muted-foreground">
                Current rate {formatPercent(selectedDCA?.recoveryRate)} · previous target {formatPercent(selectedDCA?.performanceTarget)}
              </p>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setShowTargetDialog(false)}>
                Cancel
              </Button>
              <Button onClick={handleSetTarget} disabled={!newTarget}>
                Set target
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Flag dialog */}
        <Dialog open={showFlagDialog} onOpenChange={setShowFlagDialog}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Flag for review</DialogTitle>
              <DialogDescription>
                Flag {selectedDCA?.name} for management review. Flagged agencies get no automatic allocations.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <label htmlFor="agency-flag-reason" className="text-sm font-medium">
                Reason <span className="text-danger">*</span>
              </label>
              <Textarea
                id="agency-flag-reason"
                placeholder="Why this agency needs review"
                value={flagReason}
                onChange={(e) => setFlagReason(e.target.value)}
                rows={4}
              />
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setShowFlagDialog(false)}>
                Cancel
              </Button>
              <Button variant="destructive" onClick={handleFlag} disabled={!flagReason}>
                Flag agency
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Compare dialog */}
        <Dialog open={showCompareDialog} onOpenChange={setShowCompareDialog}>
          <DialogContent className="sm:max-w-4xl">
            <DialogHeader>
              <DialogTitle>Compare agencies</DialogTitle>
              <DialogDescription>Side-by-side figures for the selected agencies.</DialogDescription>
            </DialogHeader>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              {compareDCAs.map((id) => {
                const dca = dcas.find((d) => d.id === id);
                if (!dca) return null;
                const rows: [string, string, string?][] = [
                  ["Recovery rate", formatPercent(dca.recoveryRate), recoveryText(dca.recoveryRate)],
                  ["SLA compliance", formatPercent(dca.slaCompliance)],
                  ["Efficiency score", String(getEfficiencyScore(dca))],
                  ["Average resolution", `${dca.avgResolutionDays} days`],
                  ["Active cases", String(dca.activeCases)],
                  ["Total recovered", formatInr(dca.totalRecovered)],
                ];

                return (
                  <div key={dca.id} className="rounded-md border border-divider p-4">
                    <div className="mb-3 flex items-center gap-3">
                      <AgencyMark name={dca.name} />
                      <div className="min-w-0">
                        <p className="truncate font-medium">{dca.name}</p>
                        <StatusDot tone={IMPORTANCE[dca.importance].tone} className="text-xs">{IMPORTANCE[dca.importance].label}</StatusDot>
                      </div>
                    </div>
                    <dl className="space-y-2 text-sm">
                      {rows.map(([label, value, tone]) => (
                        <div key={label} className="flex justify-between gap-2">
                          <dt className="text-muted-foreground">{label}</dt>
                          <dd className={cn("font-medium tabular-nums", tone)}>{value}</dd>
                        </div>
                      ))}
                    </dl>
                    <div className="mt-4">
                      <p className="mb-1 text-xs text-muted-foreground">Monthly recovery rate</p>
                      <Sparkline data={dca.monthlyTrend} trend={dca.trend} />
                    </div>
                  </div>
                );
              })}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setShowCompareDialog(false)}>
                Close
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Export dialog */}
        <Dialog open={showExportDialog} onOpenChange={setShowExportDialog}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Export agency report</DialogTitle>
              <DialogDescription>
                Export {selectedDCAs.length > 0 ? `${selectedDCAs.length} selected` : filteredDCAs.length} agency(s) to CSV.
              </DialogDescription>
            </DialogHeader>
            <p className="rounded-md bg-canvas px-4 py-3 text-sm text-muted-foreground">
              Columns: name, recovery rate, SLA compliance, active cases, total recovered, status and specialisation.
            </p>
            <DialogFooter>
              <Button variant="outline" onClick={() => setShowExportDialog(false)}>
                Cancel
              </Button>
              <Button onClick={handleExport}>
                <Download aria-hidden="true" />
                Export CSV
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Funnel stage dialog */}
        <Dialog open={showFunnelDetailDialog} onOpenChange={setShowFunnelDetailDialog}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{selectedFunnelStage?.name}</DialogTitle>
              <DialogDescription>Figures for {selectedFunnelStage?.stage.toLowerCase()}.</DialogDescription>
            </DialogHeader>
            {selectedFunnelStage && (
              <dl className="grid grid-cols-2 gap-3">
                {[
                  ["Active cases", String(selectedFunnelStage.cases)],
                  ["Recovered", String(selectedFunnelStage.recovered)],
                  ["Value", selectedFunnelStage.value],
                  [
                    "Recovery rate",
                    formatPercent(selectedFunnelStage.cases ? (selectedFunnelStage.recovered / selectedFunnelStage.cases) * 100 : null),
                  ],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-md bg-canvas px-4 py-3">
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="font-serif text-2xl tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={() => setShowFunnelDetailDialog(false)}>
                Close
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Leaderboard sheet */}
        <Sheet open={showLeaderboardSheet} onOpenChange={setShowLeaderboardSheet}>
          <SheetContent className="w-full sm:max-w-md">
            <SheetHeader className="px-5 pt-5">
              <SheetTitle>Leaderboard</SheetTitle>
              <SheetDescription>Ranked by recovery rate</SheetDescription>
            </SheetHeader>
            <div className="max-h-[calc(100dvh-140px)] overflow-y-auto px-5 pb-6">
              {byRecovery.length === 0 ? (
                <EmptyState>No agencies yet.</EmptyState>
              ) : (
                <ol className="divide-y divide-divider">
                  {byRecovery.map((dca, idx) => {
                    const prevRank = dcas.findIndex((d) => d.id === dca.id) + 1;
                    const rankChange = prevRank - (idx + 1);

                    return (
                      <li key={dca.id}>
                        <button
                          type="button"
                          className="flex min-h-12 w-full items-center gap-3 py-2.5 text-left"
                          onClick={() => {
                            setSelectedDCA(dca);
                            setShowLeaderboardSheet(false);
                            setShowDCADetails(true);
                          }}
                        >
                          <span className={cn("w-7 font-serif text-xl tabular-nums", idx === 0 ? "text-gold-text" : "text-muted-foreground")}>
                            {idx + 1}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium hover:underline">{dca.name}</span>
                            <span className="block text-xs text-muted-foreground">{cap(dca.specialization)}</span>
                          </span>
                          <span className="text-right">
                            <span className={cn("block font-medium tabular-nums", recoveryText(dca.recoveryRate))}>
                              {formatPercent(dca.recoveryRate)}
                            </span>
                            {rankChange !== 0 && (
                              <span className={cn("flex items-center justify-end gap-0.5 text-xs", rankChange > 0 ? "text-success-fg" : "text-danger-fg")}>
                                {rankChange > 0 ? <ChevronUp className="size-3" aria-hidden="true" /> : <ChevronDown className="size-3" aria-hidden="true" />}
                                <span className="sr-only">{rankChange > 0 ? "Up" : "Down"}</span>
                                {Math.abs(rankChange)}
                              </span>
                            )}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
          </SheetContent>
        </Sheet>

        {/* History sheet */}
        <Sheet open={showHistorySheet} onOpenChange={setShowHistorySheet}>
          <SheetContent className="w-full sm:max-w-md">
            <SheetHeader className="px-5 pt-5">
              <SheetTitle>Activity history</SheetTitle>
              <SheetDescription>Actions taken on this page in this session</SheetDescription>
            </SheetHeader>
            <div className="max-h-[calc(100dvh-140px)] overflow-y-auto px-5 pb-6">
              {activityLog.length === 0 ? (
                <EmptyState>No activity recorded yet.</EmptyState>
              ) : (
                <ul className="divide-y divide-divider">
                  {activityLog.map((activity) => (
                    <li key={activity.id} className="py-3">
                      <p className="text-sm font-medium">{activity.action}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {activity.dcaName} · {activity.user} · {formatDateTime(activity.timestamp)}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </SheetContent>
        </Sheet>

        {/* Workload balance dialog */}
        <Dialog open={showWorkloadDialog} onOpenChange={setShowWorkloadDialog}>
          <DialogContent className="sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>Workload balance</DialogTitle>
              <DialogDescription>Active cases across the agencies. Bar colour shows each agency&apos;s recovery rate.</DialogDescription>
            </DialogHeader>
            <ul className="space-y-4">
              {dcas.map((dca) => {
                const percentage = totalActive > 0 ? (dca.activeCases / totalActive) * 100 : 0;
                return (
                  <li key={dca.id} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-sm">
                      <span className="font-medium">{dca.name}</span>
                      <span className="text-muted-foreground tabular-nums">{dca.activeCases} cases ({percentage.toFixed(1)}%)</span>
                    </div>
                    <Bar percent={percentage} colorClass={recoveryColor(dca.recoveryRate)} />
                  </li>
                );
              })}
            </ul>
            <DialogFooter>
              <Button variant="outline" onClick={() => setShowWorkloadDialog(false)}>
                Close
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Key figure drill-down */}
        <Dialog open={!!showCardDrillDown} onOpenChange={() => setShowCardDrillDown(null)}>
          <DialogContent className="sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>{showCardDrillDown ? drillTitle[showCardDrillDown] : ""}</DialogTitle>
              <DialogDescription>Select an agency to open its profile.</DialogDescription>
            </DialogHeader>
            {dcas.length === 0 ? (
              <EmptyState>No agencies yet.</EmptyState>
            ) : (
              <ul className="max-h-[400px] divide-y divide-divider overflow-y-auto">
                {dcas.map((dca) => (
                  <li key={dca.id}>
                    <button
                      type="button"
                      className="flex min-h-12 w-full items-center justify-between gap-3 py-2.5 text-left"
                      onClick={() => {
                        setShowCardDrillDown(null);
                        handleViewDetails(dca);
                      }}
                    >
                      <span className="min-w-0">
                        <StatusDot tone={IMPORTANCE[dca.importance].tone}>
                          <span className="font-medium text-ink hover:underline">{dca.name}</span>
                        </StatusDot>
                        <span className="block pl-3.5 text-xs text-muted-foreground">
                          {cap(dca.status)} · {cap(dca.specialization)}
                        </span>
                      </span>
                      <span className="font-medium tabular-nums">
                        {showCardDrillDown === "dcas" && `${dca.activeCases} cases`}
                        {showCardDrillDown === "recovery" && (
                          <span className={recoveryText(dca.recoveryRate)}>{formatPercent(dca.recoveryRate)}</span>
                        )}
                        {showCardDrillDown === "recovered" && formatInr(dca.totalRecovered)}
                        {showCardDrillDown === "sla" && (
                          <StatusDot tone={slaTone(dca.slaCompliance)}>{formatPercent(dca.slaCompliance)}</StatusDot>
                        )}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={() => setShowCardDrillDown(null)}>
                Close
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </DashboardLayout>
  );
}
