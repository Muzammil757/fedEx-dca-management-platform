"use client";
import { Suspense } from "react";
import { useState, useEffect, useCallback, useMemo } from "react";
import { useSearchParams } from "next/navigation";
import { DashboardLayout } from "@/components/DashboardLayout";
import { formatDateTime } from "@/components/cases/case-display";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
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
  AlertTriangle,
  ArrowUpCircle,
  Bell,
  Calendar,
  Check,
  CheckCircle,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  History,
  MoreVertical,
  Pause,
  Play,
  RefreshCw,
  Scale,
  Search,
  X,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { CaseId, KpiTile, PageHeader, Panel } from "@/components/shared/page";
import { PriorityPill, SlaStatus, StatusDot, Tag, type Tone } from "@/components/shared/status";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { useAppData } from "@/lib/data/app-data-context";
import { caseApi } from "@/lib/data/case-api";
import { governanceApi } from "@/lib/data/governance-api";
import { useAuth } from "@/lib/auth/auth-context";
import { formatInr, formatInrExact, formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";
import { MoreMenu } from "@/components/shared/more-menu";

// Helper to map backend stage to UI stage
const mapStage = (stage: string): SLACase["stage"] => {
  const stageMap: Record<string, SLACase["stage"]> = {
    initial_contact: "initial_contact",
    negotiation: "negotiation",
    payment_plan: "payment_plan",
    legal_review: "legal_review",
    escalated: "escalated",
  };
  return stageMap[stage] || "initial_contact";
};

// Types
interface SLACase {
  id: string;
  caseNumber: string;
  debtorName: string;
  debtorPhone: string;
  debtorEmail: string;
  amount: number;
  dueDate: string;
  slaDeadline: string;
  timeRemaining: number; // in hours
  status: "on-track" | "at-risk" | "breached" | "resolved";
  priority: "critical" | "high" | "medium" | "low";
  stage: "initial_contact" | "negotiation" | "payment_plan" | "legal_review" | "escalated";
  assignedTo: string;
  lastContact: string;
  attempts: number;
  notes: string;
  dcaName: string;
  isEscalated: boolean;
  isPaused: boolean;
  extendedDeadline?: string;
}

interface WorkflowStage {
  id: string;
  key: SLACase["stage"];
  name: string;
  count: number;
  avgTime: string;
  status: "healthy" | "warning" | "critical";
}

interface SLAAlert {
  id: string;
  type: "breach" | "warning" | "info";
  message: string;
  caseId: string;
  timestamp: string;
  isRead: boolean;
}

interface ActivityLog {
  id: string;
  action: string;
  caseId: string;
  user: string;
  timestamp: string;
}

// Initial empty state - populated from backend
const initialCases: SLACase[] = [];

// Empty initial - computed from backend data
const initialWorkflowStages: WorkflowStage[] = [];

const initialAlerts: SLAAlert[] = [];

const STAGE_TONE: Record<WorkflowStage["status"], Tone> = {
  healthy: "success",
  warning: "warning",
  critical: "danger",
};

const STAGE_LABEL: Record<SLACase["stage"], string> = {
  initial_contact: "Initial contact",
  negotiation: "Negotiation",
  payment_plan: "Payment plan",
  legal_review: "Legal review",
  escalated: "Escalated",
};

const STATUS_LABEL: Record<string, string> = {
  "on-track": "On track",
  "at-risk": "At risk",
  breached: "Breached",
  resolved: "Resolved",
};

// Page-shaped skeleton while the route loads.
function LoadingSkeleton() {
  return (
    <DashboardLayout>
      <div className="flex flex-col gap-[22px]" aria-busy="true">
        <div className="h-[72px] w-64 animate-pulse rounded-md bg-divider" />
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-[repeat(auto-fit,minmax(min(100%,190px),1fr))] sm:gap-3.5">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-[92px] animate-pulse rounded-lg bg-divider sm:h-[122px]" />
          ))}
        </div>
        <div className="h-[132px] animate-pulse rounded-lg bg-divider" />
        <LoadingState rows={5} rowClassName="h-14" label="Loading SLA cases" />
      </div>
    </DashboardLayout>
  );
}

function SLAMonitoringContent() {  // Get URL search params for pre-filtering
  const searchParams = useSearchParams();
  const filterParam = searchParams.get("filter");
  
  // Backend data integration
  const { data, isLoading: isDataLoading, error: dataError, refresh: refreshData } = useAppData();
  // Role gating (PLAN section 6): escalate is for admins and DCA managers;
  // legal action, SLA changes and resolving are enterprise-admin actions.
  const { user, isAdmin } = useAuth();
  const canEscalate = isAdmin || user?.role === "dca_manager";
  
  // Loading State
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [lastRefresh, setLastRefresh] = useState<Date>(new Date());

  // Data State
  const [cases, setCases] = useState<SLACase[]>(initialCases);
  const [alerts, setAlerts] = useState<SLAAlert[]>(initialAlerts);
  const [alertsError, setAlertsError] = useState<string | null>(null);
  const [activityLog, setActivityLog] = useState<ActivityLog[]>([]);

  // Compute workflow stages from cases
  const workflowStages = useMemo<WorkflowStage[]>(() => {
    if (cases.length === 0) return initialWorkflowStages;
    
    const stageMap: Record<string, { count: number; totalDays: number }> = {
      "initial_contact": { count: 0, totalDays: 0 },
      "negotiation": { count: 0, totalDays: 0 },
      "payment_plan": { count: 0, totalDays: 0 },
      "legal_review": { count: 0, totalDays: 0 },
      "escalated": { count: 0, totalDays: 0 },
    };
    
    cases.forEach(c => {
      if (stageMap[c.stage]) {
        stageMap[c.stage].count++;
        // Estimate days in stage based on attempts
        stageMap[c.stage].totalDays += Math.max(1, c.attempts * 1.5);
      }
    });
    
    return Object.entries(stageMap).map(([stage, data], idx) => {
      const avgDays = data.count > 0 ? (data.totalDays / data.count).toFixed(1) : "0";
      const status: WorkflowStage["status"] = 
        parseFloat(avgDays) > 7 ? "critical" : 
        parseFloat(avgDays) > 4 ? "warning" : "healthy";
      return {
        id: (idx + 1).toString(),
        key: stage as SLACase["stage"],
        name: STAGE_LABEL[stage as SLACase["stage"]],
        count: data.count,
        avgTime: `${avgDays} days`,
        status,
      };
    });
  }, [cases]);

  // SLA alerts raised by the daily SLA job (GET /api/sla-alerts, case scope).
  const loadAlerts = useCallback(async () => {
    const result = await governanceApi.slaAlerts({ limit: 100 });
    if (!result.ok) {
      setAlertsError(result.error);
      return;
    }
    setAlertsError(null);
    setAlerts(
      result.data.alerts.map((a) => ({
        id: a.id,
        type: a.alertType === "breach" ? "breach" : "warning",
        message: a.message,
        caseId: a.caseId,
        timestamp: a.createdAt,
        isRead: a.isRead,
      }))
    );
  }, []);
  useEffect(() => {
    loadAlerts();
  }, [loadAlerts]);

  // Transform backend data when available
  useEffect(() => {
    if (data?.cases && data.cases.length > 0) {
      const transformedCases: SLACase[] = data.cases.map(c => {
        const dueDate = new Date(c.dueDate || c.createdAt);
        // Computed by the server from the SLA policy (docs/PLAN.md section 6).
        const nextDue = c.sla.nextDueAt ?? c.sla.resolveDueAt;
        const slaDeadline = nextDue ? new Date(nextDue) : dueDate;
        const timeRemaining = c.sla.hoursRemaining ?? 0;
        const status: SLACase["status"] =
          c.slaStatus === "met" || ["resolved", "closed", "written_off"].includes(c.status)
            ? "resolved"
            : c.slaStatus === "breached" || c.slaStatus === "at-risk"
              ? c.slaStatus
              : "on-track";

        return {
          id: c.id.toString(),
          caseNumber: c.caseNumber,
          debtorName: c.customer?.name || "Unknown",
          debtorPhone: c.customer?.phone || "",
          debtorEmail: c.customer?.email || "",
          amount: parseFloat(c.overdueAmount),
          dueDate: dueDate.toISOString().split("T")[0],
          slaDeadline: slaDeadline.toISOString().split("T")[0],
          timeRemaining,
          status,
          priority: c.priority.toLowerCase() as SLACase["priority"],
          stage: mapStage(c.stage || "initial_contact"),
          assignedTo: c.dcaAgency?.contactPhone ? `Agent (${c.dcaAgency.contactPhone})` : "Unassigned",
          lastContact: c.lastContact ? new Date(c.lastContact).toISOString().split("T")[0] : new Date().toISOString().split("T")[0],
          attempts: c.contactAttempts || 0,
          notes: c.notes || "",
          dcaName: c.dcaAgency?.agencyName || "Unassigned",
          isEscalated: c.isEscalated,
          isPaused: c.isPaused,
          extendedDeadline: c.sla.extensionHours > 0 ? `+${Math.round(c.sla.extensionHours / 24)} days` : undefined,
        };
      });
      setCases(transformedCases);
    }
  }, [data?.cases]);

  // Compute SLA metrics from data
  const slaMetrics = useMemo(() => {
    if (data?.slaMetrics) return data.slaMetrics;
    return {
      onTrack: cases.filter(c => c.status === "on-track").length,
      atRisk: cases.filter(c => c.status === "at-risk").length,
      breached: cases.filter(c => c.status === "breached").length,
      resolved: cases.filter(c => c.status === "resolved").length,
      complianceRate: 0,
      avgResolutionTime: 0,
    };
  }, [data?.slaMetrics, cases]);

  // Filter State - initialize from URL params if present
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>(filterParam || "all");
  const [priorityFilter, setPriorityFilter] = useState<string>("all");
  const [stageFilter, setStageFilter] = useState<string>("all");
  const [dcaFilter, setDcaFilter] = useState<string>("all");
  const [assigneeFilter, setAssigneeFilter] = useState<string>("all");

  // Update filter when URL param changes
  useEffect(() => {
    if (filterParam) {
      setStatusFilter(filterParam);
    }
  }, [filterParam]);

  // Sort State
  const [sortField, setSortField] = useState<keyof SLACase>("timeRemaining");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc");

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 5;

  // Selection State
  const [selectedCases, setSelectedCases] = useState<string[]>([]);
  const [selectAll, setSelectAll] = useState(false);

  // Dialog State
  const [selectedCase, setSelectedCase] = useState<SLACase | null>(null);
  const [showCaseDetails, setShowCaseDetails] = useState(false);
  const [showEscalateDialog, setShowEscalateDialog] = useState(false);
  const [showLegalDialog, setShowLegalDialog] = useState(false);
  const [showExtendDialog, setShowExtendDialog] = useState(false);
  const [showResolveDialog, setShowResolveDialog] = useState(false);
  const [showBulkActionDialog, setShowBulkActionDialog] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [showHistorySheet, setShowHistorySheet] = useState(false);
  const [showExportDialog, setShowExportDialog] = useState(false);

  // Form State
  const [escalationReason, setEscalationReason] = useState("");
  const [legalNotes, setLegalNotes] = useState("");
  const [extensionDays, setExtensionDays] = useState("7");
  const [extensionReason, setExtensionReason] = useState("");
  const [resolutionNotes, setResolutionNotes] = useState("");
  const [bulkAction, setBulkAction] = useState("");

  // Auto-refresh effect
  useEffect(() => {
    if (!autoRefresh) return;
    const interval = setInterval(() => {
      handleRefresh();
    }, 30000); // 30 seconds
    return () => clearInterval(interval);
  }, [autoRefresh]);

  // Add activity log entry
  const addActivity = useCallback((action: string, caseId: string) => {
    const newActivity: ActivityLog = {
      id: Date.now().toString(),
      action,
      caseId,
      user: "Current User",
      timestamp: new Date().toISOString(),
    };
    setActivityLog((prev) => [newActivity, ...prev].slice(0, 100));
  }, []);

  // Refresh handler
  const handleRefresh = useCallback(() => {
    setIsRefreshing(true);
    refreshData(); // Refresh backend data
    loadAlerts();
    setTimeout(() => {
      setLastRefresh(new Date());
      setIsRefreshing(false);
      toast.success("Data refreshed successfully");
    }, 1000);
  }, [refreshData, loadAlerts]);

  // Sort handler
  const handleSort = (field: keyof SLACase) => {
    if (sortField === field) {
      setSortDirection(sortDirection === "asc" ? "desc" : "asc");
    } else {
      setSortField(field);
      setSortDirection("asc");
    }
  };

  // Filter cases
  const filteredCases = cases.filter((c) => {
    const matchesSearch =
      searchQuery === "" ||
      c.caseNumber.toLowerCase().includes(searchQuery.toLowerCase()) ||
      c.debtorName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      c.assignedTo.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesStatus = statusFilter === "all" || c.status === statusFilter;
    const matchesPriority = priorityFilter === "all" || c.priority === priorityFilter;
    const matchesStage = stageFilter === "all" || c.stage === stageFilter;
    const matchesDca = dcaFilter === "all" || c.dcaName === dcaFilter;
    const matchesAssignee = assigneeFilter === "all" || c.assignedTo === assigneeFilter;

    return matchesSearch && matchesStatus && matchesPriority && matchesStage && matchesDca && matchesAssignee;
  });

  // Sort cases
  const sortedCases = [...filteredCases].sort((a, b) => {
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
  const totalPages = Math.ceil(sortedCases.length / itemsPerPage);
  const paginatedCases = sortedCases.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );

  // Selection handlers
  const handleSelectCase = (caseId: string) => {
    setSelectedCases((prev) =>
      prev.includes(caseId) ? prev.filter((id) => id !== caseId) : [...prev, caseId]
    );
  };

  const handleSelectAll = () => {
    if (selectAll) {
      setSelectedCases([]);
    } else {
      setSelectedCases(paginatedCases.map((c) => c.id));
    }
    setSelectAll(!selectAll);
  };

  // Action handlers: each calls the API, then reloads the cases and alerts.
  const afterChange = () => {
    refreshData();
    loadAlerts();
  };

  const changeStatus = async (target: SLACase, status: "escalated" | "legal_review" | "resolved", reason: string, done: string) => {
    const result = await caseApi.changeStatus(target.id, status, reason.trim() || undefined);
    if (!result.ok) {
      toast.error(`${target.caseNumber}: not changed`, { description: result.error });
      return false;
    }
    addActivity(`${done}${reason ? `: ${reason}` : ""}`, target.id);
    toast.success(`${target.caseNumber}: ${done.toLowerCase()}`);
    return true;
  };

  const handleEscalate = async () => {
    if (!selectedCase) return;
    await changeStatus(selectedCase, "escalated", escalationReason, "Escalated");
    setShowEscalateDialog(false);
    setEscalationReason("");
    setSelectedCase(null);
    afterChange();
  };

  const handleLegalAction = async () => {
    if (!selectedCase) return;
    await changeStatus(selectedCase, "legal_review", legalNotes, "Sent to legal review");
    setShowLegalDialog(false);
    setLegalNotes("");
    setSelectedCase(null);
    afterChange();
  };

  const extendOne = async (target: SLACase, hours: number, reason: string) => {
    const result = await governanceApi.extendSla(target.id, hours, reason);
    if (!result.ok) {
      toast.error(`${target.caseNumber}: SLA not extended`, { description: result.error });
      return false;
    }
    addActivity(`SLA extended by ${hours / 24} days: ${reason}`, target.id);
    return true;
  };

  const handleExtendSla = async () => {
    if (!selectedCase) return;
    if (await extendOne(selectedCase, parseInt(extensionDays) * 24, extensionReason.trim())) {
      toast.success(`SLA extended by ${extensionDays} days for ${selectedCase.caseNumber}`);
    }
    setShowExtendDialog(false);
    setExtensionDays("7");
    setExtensionReason("");
    setSelectedCase(null);
    afterChange();
  };

  const handleResolve = async () => {
    if (!selectedCase) return;
    await changeStatus(selectedCase, "resolved", resolutionNotes, "Resolved");
    setShowResolveDialog(false);
    setResolutionNotes("");
    setSelectedCase(null);
    afterChange();
  };

  const handleBulkAction = async () => {
    if (selectedCases.length === 0 || !bulkAction) return;
    const targets = cases.filter((c) => selectedCases.includes(c.id));
    let changed = 0;
    for (const target of targets) {
      const ok =
        bulkAction === "escalate"
          ? await changeStatus(target, "escalated", "Bulk escalation from SLA Monitoring", "Escalated")
          : await extendOne(target, 48, "Bulk extension from SLA Monitoring");
      if (ok) changed += 1;
    }
    toast.success(
      bulkAction === "escalate" ? `${changed} of ${targets.length} case(s) escalated` : `SLA extended by 48 hours for ${changed} of ${targets.length} case(s)`
    );
    setShowBulkActionDialog(false);
    setBulkAction("");
    setSelectedCases([]);
    setSelectAll(false);
    afterChange();
  };

  const handleExportCSV = () => {
    const dataToExport = selectedCases.length > 0 
      ? cases.filter((c) => selectedCases.includes(c.id))
      : filteredCases;

    const headers = ["Case Number", "Debtor Name", "Amount", "Status", "Priority", "Stage", "Time Remaining", "Assigned To", "DCA"];
    const csvContent = [
      headers.join(","),
      ...dataToExport.map((c) =>
        [c.caseNumber, c.debtorName, c.amount, c.status, c.priority, c.stage, `${c.timeRemaining}h`, c.assignedTo, c.dcaName].join(",")
      ),
    ].join("\n");

    const blob = new Blob([csvContent], { type: "text/csv" });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `sla-report-${new Date().toISOString().split("T")[0]}.csv`;
    a.click();
    window.URL.revokeObjectURL(url);

    addActivity(`Exported ${dataToExport.length} cases to CSV`, "system");
    toast.success(`Exported ${dataToExport.length} cases to CSV`);
    setShowExportDialog(false);
  };

  const handleMarkAlertRead = async (alertId: string) => {
    const result = await governanceApi.readSlaAlert(alertId);
    if (!result.ok) {
      toast.error("The alert was not marked read", { description: result.error });
      return;
    }
    setAlerts((prev) => prev.map((a) => (a.id === alertId ? { ...a, isRead: true } : a)));
  };

  const clearFilters = () => {
    setSearchQuery("");
    setStatusFilter("all");
    setPriorityFilter("all");
    setStageFilter("all");
    setDcaFilter("all");
    setAssigneeFilter("all");
    setCurrentPage(1);
  };

  // Statistics
  const stats = {
    total: cases.length,
    onTrack: cases.filter((c) => c.status === "on-track").length,
    atRisk: cases.filter((c) => c.status === "at-risk").length,
    breached: cases.filter((c) => c.status === "breached").length,
    resolved: cases.filter((c) => c.status === "resolved").length,
    unreadAlerts: alerts.filter((a) => !a.isRead).length,
  };

  const formatTimeRemaining = (hours: number) => {
    if (hours < 0) return `${Math.abs(hours)}h overdue`;
    if (hours < 24) return `${hours}h remaining`;
    const days = Math.floor(hours / 24);
    return `${days}d ${hours % 24}h remaining`;
  };

  const timeTone = (hours: number) =>
    hours < 0 ? "text-danger-fg" : hours < 24 ? "text-warning-fg" : "text-ink";

  const statusCell = (status: SLACase["status"]) =>
    status === "resolved" ? <StatusDot tone="neutral">Resolved</StatusDot> : <SlaStatus status={status} />;

  // Get unique values for filters
  const uniqueDcas = Array.from(new Set(cases.map((c) => c.dcaName)));
  const uniqueAssignees = Array.from(new Set(cases.map((c) => c.assignedTo)));

  // First load (no data yet) shows skeletons; a failed first load shows Retry.
  const firstLoad = !data && isDataLoading;
  const loadFailed = !data && !isDataLoading && Boolean(dataError);
  const hasFilters =
    statusFilter !== "all" ||
    priorityFilter !== "all" ||
    stageFilter !== "all" ||
    dcaFilter !== "all" ||
    assigneeFilter !== "all" ||
    searchQuery !== "";

  const shareOf = (n: number) => (stats.total > 0 ? `${formatPercent((n / stats.total) * 100)} of cases` : "No cases");

  const tiles: { key: string; label: string; value: number; note: string; tone?: "negative" }[] = [
    { key: "all", label: "Total cases", value: stats.total, note: `${stats.resolved} resolved` },
    { key: "on-track", label: "On track", value: stats.onTrack, note: shareOf(stats.onTrack) },
    { key: "at-risk", label: "At risk", value: stats.atRisk, note: "Requires attention" },
    {
      key: "breached",
      label: "Breached",
      value: stats.breached,
      note: stats.breached > 0 ? "Immediate action needed" : "None breached",
      tone: stats.breached > 0 ? "negative" : undefined,
    },
  ];

  const sortHead = (field: keyof SLACase, label: string) => (
    <th className="px-3 py-2.5 text-left" aria-sort={sortField === field ? (sortDirection === "asc" ? "ascending" : "descending") : undefined}>
      <button
        type="button"
        className="eyebrow inline-flex min-h-8 items-center gap-1 hover:text-ink"
        onClick={() => handleSort(field)}
      >
        {label}
        {sortField === field &&
          (sortDirection === "asc" ? <ChevronUp className="size-3.5" aria-hidden="true" /> : <ChevronDown className="size-3.5" aria-hidden="true" />)}
      </button>
    </th>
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

  return (
    <DashboardLayout>
      <div className="flex flex-col gap-[22px]">
        <PageHeader
          eyebrow="Service levels"
          title="SLA monitoring"
          description={`SLA compliance across the open cases · updated ${lastRefresh.toLocaleTimeString()}`}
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
              <Button
                variant="outline"
                onClick={() => setShowNotifications(!showNotifications)}
                aria-expanded={showNotifications}
              >
                <Bell aria-hidden="true" />
                Alerts
                {stats.unreadAlerts > 0 && (
                  <span className="rounded-full bg-danger px-1.5 text-xs font-medium text-white tabular-nums">
                    {stats.unreadAlerts}
                  </span>
                )}
              </Button>
              <Button variant="outline" className="max-sm:hidden" onClick={() => setShowHistorySheet(true)}>
                <History aria-hidden="true" />
                History
              </Button>
              <Button variant="outline" className="max-sm:hidden" onClick={() => setShowExportDialog(true)}>
                <Download aria-hidden="true" />
                Export
              </Button>
              <MoreMenu
                items={[
                  { label: autoRefresh ? "Turn auto-refresh off" : "Turn auto-refresh on", onSelect: () => setAutoRefresh(!autoRefresh) },
                  { label: "History", onSelect: () => setShowHistorySheet(true) },
                  { label: "Export", onSelect: () => setShowExportDialog(true) },
                ]}
              />
            </>
          }
        />

        {loadFailed && (
          <ErrorState message={`SLA data could not be loaded. ${dataError}`} onRetry={() => refreshData()} />
        )}

        {/* SLA alerts from the daily job */}
        {showNotifications && (
          <Panel
            title="SLA alerts"
            action={
              <Button variant="ghost" size="icon" onClick={() => setShowNotifications(false)} aria-label="Close alerts">
                <X aria-hidden="true" />
              </Button>
            }
            divided
          >
            <div className="max-h-72 overflow-y-auto p-3">
              {alertsError ? (
                <ErrorState message={`Alerts could not be loaded. ${alertsError}`} onRetry={() => void loadAlerts()} />
              ) : alerts.length === 0 ? (
                <EmptyState>No SLA alerts.</EmptyState>
              ) : (
                <ul className="space-y-1.5">
                  {alerts.map((alert) => (
                    <li
                      key={alert.id}
                      className={cn(
                        "flex items-start gap-3 rounded-md px-3 py-2.5",
                        !alert.isRead ? "bg-selected" : ""
                      )}
                    >
                      {alert.type === "breach" ? (
                        <XCircle className="mt-0.5 size-4 shrink-0 text-danger" aria-label="Breach" />
                      ) : (
                        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-label="Warning" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className={cn("text-sm", !alert.isRead && "font-medium")}>{alert.message}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">{formatDateTime(alert.timestamp)}</p>
                      </div>
                      {!alert.isRead && (
                        <Button variant="ghost" size="icon" onClick={() => handleMarkAlertRead(alert.id)} aria-label="Mark as read">
                          <Check aria-hidden="true" />
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Panel>
        )}

        {/* Status tiles: click to filter */}
        <section aria-label="SLA status" className="grid grid-cols-2 gap-2.5 sm:grid-cols-[repeat(auto-fit,minmax(min(100%,190px),1fr))] sm:gap-3.5">
          {firstLoad || loadFailed
            ? Array.from({ length: 4 }, (_, i) => (
                <div key={i} className="h-[92px] animate-pulse rounded-lg bg-divider sm:h-[122px]" aria-hidden="true" />
              ))
            : tiles.map((tile) => (
                <button
                  key={tile.key}
                  type="button"
                  onClick={() => setStatusFilter(tile.key)}
                  aria-pressed={statusFilter === tile.key}
                  className={cn(
                    "rounded-lg text-left transition-colors [&>div]:h-full",
                    statusFilter === tile.key && tile.key !== "all" && "[&>div]:border-gold"
                  )}
                >
                  <KpiTile label={tile.label} value={tile.value} note={tile.note} tone={tile.tone} />
                </button>
              ))}
        </section>

        {/* Workflow stages */}
        <Panel title="Workflow stages" description="Open cases by recovery stage. Click a stage to filter.">
          {firstLoad ? (
            <LoadingState rows={1} rowClassName="h-[84px]" label="Loading stages" />
          ) : workflowStages.length === 0 ? (
            <EmptyState>No cases in any stage yet.</EmptyState>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,150px),1fr))] gap-2.5">
              {workflowStages.map((stage) => (
                <button
                  key={stage.id}
                  type="button"
                  onClick={() => setStageFilter(stageFilter === stage.key ? "all" : stage.key)}
                  aria-pressed={stageFilter === stage.key}
                  className={cn(
                    "rounded-md border px-4 py-3 text-left transition-colors hover:bg-accent",
                    stageFilter === stage.key ? "border-gold bg-selected" : "border-divider bg-canvas"
                  )}
                >
                  <StatusDot tone={STAGE_TONE[stage.status]}>
                    <span className="text-[13px] text-ink">{stage.name}</span>
                  </StatusDot>
                  <p className="mt-1.5 font-serif text-[26px] leading-tight tabular-nums">{stage.count}</p>
                  <p className="text-xs text-muted-foreground">Average {stage.avgTime}</p>
                </button>
              ))}
            </div>
          )}
        </Panel>

        {/* Filters */}
        <div className="grid grid-cols-2 gap-2.5 sm:flex sm:flex-wrap sm:items-center">
          <div className="relative col-span-2 min-w-[220px] flex-[1_1_260px] max-sm:min-w-0">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              placeholder="Search cases, debtors or agents"
              aria-label="Search cases"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-9"
            />
          </div>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-full sm:w-[150px]" aria-label="Status">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              <SelectItem value="on-track">On track</SelectItem>
              <SelectItem value="at-risk">At risk</SelectItem>
              <SelectItem value="breached">Breached</SelectItem>
              <SelectItem value="resolved">Resolved</SelectItem>
            </SelectContent>
          </Select>
          <Select value={priorityFilter} onValueChange={setPriorityFilter}>
            <SelectTrigger className="w-full sm:w-[150px]" aria-label="Priority">
              <SelectValue placeholder="Priority" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All priorities</SelectItem>
              <SelectItem value="critical">Critical</SelectItem>
              <SelectItem value="high">High</SelectItem>
              <SelectItem value="medium">Medium</SelectItem>
              <SelectItem value="low">Low</SelectItem>
            </SelectContent>
          </Select>
          <Select value={stageFilter} onValueChange={setStageFilter}>
            <SelectTrigger className="w-full sm:w-[160px]" aria-label="Stage">
              <SelectValue placeholder="Stage" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All stages</SelectItem>
              {(Object.keys(STAGE_LABEL) as SLACase["stage"][]).map((key) => (
                <SelectItem key={key} value={key}>{STAGE_LABEL[key]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={dcaFilter} onValueChange={setDcaFilter}>
            <SelectTrigger className="w-full sm:w-[170px]" aria-label="Agency">
              <SelectValue placeholder="Agency" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All agencies</SelectItem>
              {uniqueDcas.map((dca) => (
                <SelectItem key={dca} value={dca}>{dca}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={assigneeFilter} onValueChange={setAssigneeFilter}>
            <SelectTrigger className="w-full sm:w-[170px]" aria-label="Agent">
              <SelectValue placeholder="Agent" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All agents</SelectItem>
              {uniqueAssignees.map((assignee) => (
                <SelectItem key={assignee} value={assignee}>{assignee}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          {hasFilters && (
            <Button variant="ghost" onClick={clearFilters}>
              Clear filters
            </Button>
          )}
        </div>

        {hasFilters && (
          <div className="-mt-2 flex flex-wrap gap-2">
            {searchQuery && filterChip(`Search: ${searchQuery}`, () => setSearchQuery(""))}
            {statusFilter !== "all" && filterChip(`Status: ${STATUS_LABEL[statusFilter] ?? statusFilter}`, () => setStatusFilter("all"))}
            {priorityFilter !== "all" && filterChip(`Priority: ${priorityFilter}`, () => setPriorityFilter("all"))}
            {stageFilter !== "all" && filterChip(`Stage: ${STAGE_LABEL[stageFilter as SLACase["stage"]] ?? stageFilter}`, () => setStageFilter("all"))}
            {dcaFilter !== "all" && filterChip(`Agency: ${dcaFilter}`, () => setDcaFilter("all"))}
            {assigneeFilter !== "all" && filterChip(`Agent: ${assigneeFilter}`, () => setAssigneeFilter("all"))}
          </div>
        )}

        {/* Bulk actions */}
        {selectedCases.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-rec-border bg-rec-bg px-[18px] py-3 text-sm text-rec-fg">
            <span className="font-medium">{selectedCases.length} case(s) selected</span>
            <div className="flex flex-wrap gap-2">
              {canEscalate && (
                <Button variant="outline" size="sm" onClick={() => setShowBulkActionDialog(true)}>
                  Bulk actions
                </Button>
              )}
              <Button variant="ghost" size="sm" onClick={() => { setSelectedCases([]); setSelectAll(false); }}>
                Clear selection
              </Button>
            </div>
          </div>
        )}

        {/* Cases table */}
        <Panel title="Cases by SLA" description={`${sortedCases.length} case(s)`} divided>
          {firstLoad ? (
            <LoadingState rows={5} rowClassName="h-12" className="p-5" label="Loading SLA cases" />
          ) : loadFailed ? (
            <div className="p-5">
              <ErrorState message="The cases could not be loaded." onRetry={() => refreshData()} />
            </div>
          ) : paginatedCases.length === 0 ? (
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
                {hasFilters ? "No cases match these filters." : "No cases with an SLA yet."}
              </EmptyState>
            </div>
          ) : (
            <>
              <ul className="divide-y divide-divider sm:hidden" aria-label="Cases by SLA">
                {paginatedCases.map((caseItem) => (
                  <li key={caseItem.id} className={cn("flex items-start gap-3 px-4 py-3.5", selectedCases.includes(caseItem.id) && "bg-selected")}>
                    <Checkbox
                      className="mt-1"
                      checked={selectedCases.includes(caseItem.id)}
                      onCheckedChange={() => handleSelectCase(caseItem.id)}
                      aria-label={`Select ${caseItem.caseNumber}`}
                    />
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left"
                      onClick={() => {
                        setSelectedCase(caseItem);
                        setShowCaseDetails(true);
                      }}
                    >
                      <span className="flex items-center justify-between gap-2">
                        <CaseId>{caseItem.caseNumber}</CaseId>
                        <PriorityPill priority={caseItem.priority} />
                      </span>
                      <span className="mt-1 block truncate text-sm font-medium text-ink">{caseItem.debtorName}</span>
                      <span className="block truncate text-xs text-muted-foreground">{caseItem.dcaName} · {caseItem.assignedTo}</span>
                      <span className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[13px]">
                        {statusCell(caseItem.status)}
                        <span className={cn("tabular-nums", timeTone(caseItem.timeRemaining))}>{formatTimeRemaining(caseItem.timeRemaining)}</span>
                        <span className="tabular-nums">{formatInr(caseItem.amount)}</span>
                      </span>
                      {(caseItem.isPaused || caseItem.isEscalated) && (
                        <span className="mt-2 flex gap-1.5">
                          {caseItem.isPaused && <Tag tone="neutral">Paused</Tag>}
                          {caseItem.isEscalated && <Tag tone="danger">Escalated</Tag>}
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
              <div className="relative max-sm:hidden">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-divider whitespace-nowrap">
                      <th className="w-10 py-2.5 pr-1 pl-5 text-left">
                        <Checkbox checked={selectAll} onCheckedChange={handleSelectAll} aria-label="Select all on this page" />
                      </th>
                      {sortHead("caseNumber", "Case")}
                      {sortHead("debtorName", "Debtor")}
                      {sortHead("amount", "Amount")}
                      <th className="eyebrow px-3 py-2.5 text-left">Status</th>
                      <th className="eyebrow px-3 py-2.5 text-left">Priority</th>
                      {sortHead("timeRemaining", "Time remaining")}
                      <th className="eyebrow px-3 py-2.5 text-left">Assigned to</th>
                      <th className="w-12 py-2.5 pr-5 pl-3"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-divider">
                    {paginatedCases.map((caseItem) => (
                      <tr
                        key={caseItem.id}
                        className={cn(
                          "whitespace-nowrap transition-colors hover:bg-accent/60",
                          caseItem.isPaused && "text-muted-foreground",
                          selectedCases.includes(caseItem.id) && "bg-selected"
                        )}
                      >
                        <td className="py-3 pr-1 pl-5">
                          <Checkbox
                            checked={selectedCases.includes(caseItem.id)}
                            onCheckedChange={() => handleSelectCase(caseItem.id)}
                            aria-label={`Select ${caseItem.caseNumber}`}
                          />
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              data-case-row="true"
                              className="min-h-8 hover:underline"
                              onClick={() => {
                                setSelectedCase(caseItem);
                                setShowCaseDetails(true);
                              }}
                            >
                              <CaseId>{caseItem.caseNumber}</CaseId>
                            </button>
                            {caseItem.isPaused && <Tag tone="neutral">Paused</Tag>}
                            {caseItem.isEscalated && <Tag tone="danger">Escalated</Tag>}
                          </div>
                        </td>
                        <td className="w-full max-w-0 px-3 py-3">
                          <p className="truncate font-medium text-ink" title={caseItem.debtorName}>{caseItem.debtorName}</p>
                          <p className="truncate text-xs text-muted-foreground" title={caseItem.dcaName}>{caseItem.dcaName}</p>
                        </td>
                        <td className="px-3 py-3 tabular-nums" title={formatInrExact(caseItem.amount)}>
                          {formatInr(caseItem.amount)}
                        </td>
                        <td className="px-3 py-3">{statusCell(caseItem.status)}</td>
                        <td className="px-3 py-3">
                          <PriorityPill priority={caseItem.priority} />
                        </td>
                        <td className={cn("px-3 py-3 whitespace-nowrap tabular-nums", timeTone(caseItem.timeRemaining))}>
                          {formatTimeRemaining(caseItem.timeRemaining)}
                        </td>
                        <td className="max-w-[160px] px-3 py-3">
                          <div className="truncate" title={caseItem.assignedTo}>{caseItem.assignedTo}</div>
                        </td>
                        <td className="py-3 pr-5 pl-3">
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon" aria-label={`Actions for ${caseItem.caseNumber}`}>
                                <MoreVertical aria-hidden="true" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onClick={() => {
                                setSelectedCase(caseItem);
                                setShowCaseDetails(true);
                              }}>
                                <Eye aria-hidden="true" />
                                View details
                              </DropdownMenuItem>
                              {canEscalate && <DropdownMenuSeparator />}
                              {canEscalate && (
                                <DropdownMenuItem onClick={() => {
                                  setSelectedCase(caseItem);
                                  setShowEscalateDialog(true);
                                }}>
                                  <ArrowUpCircle aria-hidden="true" />
                                  Escalate
                                </DropdownMenuItem>
                              )}
                              {isAdmin && (
                                <>
                                  <DropdownMenuItem onClick={() => {
                                    setSelectedCase(caseItem);
                                    setShowLegalDialog(true);
                                  }}>
                                    <Scale aria-hidden="true" />
                                    Legal action
                                  </DropdownMenuItem>
                                  <DropdownMenuItem onClick={() => {
                                    setSelectedCase(caseItem);
                                    setShowExtendDialog(true);
                                  }}>
                                    <Calendar aria-hidden="true" />
                                    Extend SLA
                                  </DropdownMenuItem>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem onClick={() => {
                                    setSelectedCase(caseItem);
                                    setShowResolveDialog(true);
                                  }}>
                                    <CheckCircle aria-hidden="true" />
                                    Mark resolved
                                  </DropdownMenuItem>
                                </>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-divider px-[18px] py-3 text-[13px] text-muted-foreground">
                <span>
                  Showing {(currentPage - 1) * itemsPerPage + 1}–
                  {Math.min(currentPage * itemsPerPage, sortedCases.length)} of {sortedCases.length}
                </span>
                {totalPages > 1 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button variant="outline" size="sm" disabled={currentPage === 1} onClick={() => setCurrentPage(1)}>
                      First
                    </Button>
                    <Button variant="outline" size="sm" disabled={currentPage === 1} onClick={() => setCurrentPage((p) => p - 1)}>
                      Previous
                    </Button>
                    <span className="px-2 tabular-nums">
                      Page {currentPage} of {totalPages}
                    </span>
                    <Button variant="outline" size="sm" disabled={currentPage === totalPages} onClick={() => setCurrentPage((p) => p + 1)}>
                      Next
                    </Button>
                    <Button variant="outline" size="sm" disabled={currentPage === totalPages} onClick={() => setCurrentPage(totalPages)}>
                      Last
                    </Button>
                  </div>
                )}
              </div>
            </>
          )}
        </Panel>

        {/* Case details sheet */}
        <Sheet open={showCaseDetails} onOpenChange={setShowCaseDetails}>
          <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
            <SheetHeader className="px-5 pt-5">
              <SheetTitle>Case details</SheetTitle>
              <SheetDescription>
                {selectedCase ? <CaseId>{selectedCase.caseNumber}</CaseId> : "Information for this case"}
              </SheetDescription>
            </SheetHeader>
            {selectedCase && (
              <div className="space-y-5 px-5 pb-6">
                <dl className="grid grid-cols-2 gap-4">
                  <div>
                    <dt className="text-xs text-muted-foreground">Status</dt>
                    <dd className="mt-1">{statusCell(selectedCase.status)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Priority</dt>
                    <dd className="mt-1"><PriorityPill priority={selectedCase.priority} /></dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Amount</dt>
                    <dd className="mt-0.5 font-serif text-xl tabular-nums">{formatInrExact(selectedCase.amount)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Time remaining</dt>
                    <dd className={cn("mt-0.5 font-medium tabular-nums", timeTone(selectedCase.timeRemaining))}>
                      {formatTimeRemaining(selectedCase.timeRemaining)}
                    </dd>
                  </div>
                </dl>

                <div className="border-t border-divider pt-4">
                  <h3 className="eyebrow mb-2.5">Debtor</h3>
                  <dl className="space-y-1.5 text-sm">
                    <div className="flex gap-2"><dt className="w-24 shrink-0 text-muted-foreground">Name</dt><dd>{selectedCase.debtorName}</dd></div>
                    <div className="flex gap-2">
                      <dt className="w-24 shrink-0 text-muted-foreground">Phone</dt>
                      <dd>
                        {selectedCase.debtorPhone ? (
                          <a href={`tel:${selectedCase.debtorPhone}`} className="text-gold-text hover:underline">{selectedCase.debtorPhone}</a>
                        ) : "–"}
                      </dd>
                    </div>
                    <div className="flex gap-2">
                      <dt className="w-24 shrink-0 text-muted-foreground">Email</dt>
                      <dd className="min-w-0 break-all">
                        {selectedCase.debtorEmail ? (
                          <a href={`mailto:${selectedCase.debtorEmail}`} className="text-gold-text hover:underline">{selectedCase.debtorEmail}</a>
                        ) : "–"}
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="border-t border-divider pt-4">
                  <h3 className="eyebrow mb-2.5">Case</h3>
                  <dl className="space-y-1.5 text-sm">
                    {[
                      ["Stage", STAGE_LABEL[selectedCase.stage]],
                      ["Assigned to", selectedCase.assignedTo],
                      ["Agency", selectedCase.dcaName],
                      ["Due date", selectedCase.dueDate],
                      ["SLA deadline", selectedCase.slaDeadline + (selectedCase.extendedDeadline ? ` (${selectedCase.extendedDeadline})` : "")],
                      ["Contact attempts", String(selectedCase.attempts)],
                      ["Last contact", selectedCase.lastContact],
                    ].map(([label, value]) => (
                      <div key={label} className="flex gap-2">
                        <dt className="w-32 shrink-0 text-muted-foreground">{label}</dt>
                        <dd className="tabular-nums">{value}</dd>
                      </div>
                    ))}
                  </dl>
                </div>

                <div className="border-t border-divider pt-4">
                  <h3 className="eyebrow mb-2.5">Notes</h3>
                  <p className="text-sm whitespace-pre-wrap">{selectedCase.notes || "No notes."}</p>
                </div>

                {(canEscalate || isAdmin) && (
                  <div className="flex flex-wrap gap-2 border-t border-divider pt-4">
                    {canEscalate && (
                      <Button variant="destructive" onClick={() => {
                        setShowCaseDetails(false);
                        setShowEscalateDialog(true);
                      }}>
                        Escalate
                      </Button>
                    )}
                    {isAdmin && (
                      <Button variant="outline" onClick={() => {
                        setShowCaseDetails(false);
                        setShowExtendDialog(true);
                      }}>
                        Extend SLA
                      </Button>
                    )}
                  </div>
                )}
              </div>
            )}
          </SheetContent>
        </Sheet>

        {/* Escalate dialog */}
        <Dialog open={showEscalateDialog} onOpenChange={setShowEscalateDialog}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Escalate case</DialogTitle>
              <DialogDescription>
                Escalate {selectedCase?.caseNumber} to senior management for review.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <label htmlFor="sla-escalation-reason" className="text-sm font-medium">
                Escalation reason <span className="text-danger">*</span>
              </label>
              <Textarea
                id="sla-escalation-reason"
                placeholder="Why this case needs escalating"
                value={escalationReason}
                onChange={(e) => setEscalationReason(e.target.value)}
              />
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setShowEscalateDialog(false)}>
                Cancel
              </Button>
              <Button variant="destructive" onClick={handleEscalate} disabled={!escalationReason}>
                Escalate case
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Legal action dialog */}
        <Dialog open={showLegalDialog} onOpenChange={setShowLegalDialog}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Start legal action</DialogTitle>
              <DialogDescription>
                Send {selectedCase?.caseNumber} to legal review.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-[10px] border border-rec-border bg-warning-bg px-4 py-3 text-sm text-warning-fg">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
                <p>Legal action is a significant step. Make sure the other recovery options have been tried.</p>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="sla-legal-notes" className="text-sm font-medium">
                  Legal notes <span className="text-danger">*</span>
                </label>
                <Textarea
                  id="sla-legal-notes"
                  placeholder="Reasons and relevant details for legal review"
                  value={legalNotes}
                  onChange={(e) => setLegalNotes(e.target.value)}
                  rows={4}
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setShowLegalDialog(false)}>
                Cancel
              </Button>
              <Button variant="destructive" onClick={handleLegalAction} disabled={!legalNotes}>
                Send to legal review
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Extend SLA dialog */}
        <Dialog open={showExtendDialog} onOpenChange={setShowExtendDialog}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Extend SLA deadline</DialogTitle>
              <DialogDescription>
                Extend the SLA deadline for {selectedCase?.caseNumber}.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="sla-extension-days" className="text-sm font-medium">Extension period</label>
                <Select value={extensionDays} onValueChange={setExtensionDays}>
                  <SelectTrigger id="sla-extension-days" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="3">3 days</SelectItem>
                    <SelectItem value="7">7 days</SelectItem>
                    <SelectItem value="14">14 days</SelectItem>
                    <SelectItem value="30">30 days</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="sla-extension-reason" className="text-sm font-medium">
                  Reason for extension <span className="text-danger">*</span>
                </label>
                <Textarea
                  id="sla-extension-reason"
                  placeholder="Why the deadline moves"
                  value={extensionReason}
                  onChange={(e) => setExtensionReason(e.target.value)}
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setShowExtendDialog(false)}>
                Cancel
              </Button>
              <Button onClick={handleExtendSla} disabled={!extensionReason}>
                Extend deadline
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Resolve dialog */}
        <Dialog open={showResolveDialog} onOpenChange={setShowResolveDialog}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Mark case as resolved</DialogTitle>
              <DialogDescription>
                Mark {selectedCase?.caseNumber} as resolved.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <label htmlFor="sla-resolution-notes" className="text-sm font-medium">
                Resolution notes <span className="text-danger">*</span>
              </label>
              <Textarea
                id="sla-resolution-notes"
                placeholder="How the case was resolved"
                value={resolutionNotes}
                onChange={(e) => setResolutionNotes(e.target.value)}
                rows={4}
              />
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setShowResolveDialog(false)}>
                Cancel
              </Button>
              <Button onClick={handleResolve} disabled={!resolutionNotes}>
                Mark resolved
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Bulk action dialog */}
        <Dialog open={showBulkActionDialog} onOpenChange={setShowBulkActionDialog}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Bulk actions</DialogTitle>
              <DialogDescription>
                Apply an action to {selectedCases.length} selected case(s).
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <label htmlFor="sla-bulk-action" className="text-sm font-medium">Action</label>
              <Select value={bulkAction} onValueChange={setBulkAction}>
                <SelectTrigger id="sla-bulk-action" className="w-full">
                  <SelectValue placeholder="Choose an action" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="escalate">Escalate all</SelectItem>
                  {isAdmin && <SelectItem value="extend">Extend SLA (48 hours)</SelectItem>}
                </SelectContent>
              </Select>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setShowBulkActionDialog(false)}>
                Cancel
              </Button>
              <Button onClick={handleBulkAction} disabled={!bulkAction}>
                Apply to {selectedCases.length} case(s)
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Export dialog */}
        <Dialog open={showExportDialog} onOpenChange={setShowExportDialog}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Export SLA report</DialogTitle>
              <DialogDescription>
                Export {selectedCases.length > 0 ? `${selectedCases.length} selected` : filteredCases.length} case(s) to CSV.
              </DialogDescription>
            </DialogHeader>
            <p className="rounded-md bg-canvas px-4 py-3 text-sm text-muted-foreground">
              Columns: case number, debtor name, amount, status, priority, stage, time remaining, assigned to, agency.
            </p>
            <DialogFooter>
              <Button variant="outline" onClick={() => setShowExportDialog(false)}>
                Cancel
              </Button>
              <Button onClick={handleExportCSV}>
                <Download aria-hidden="true" />
                Export CSV
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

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
                        {activity.caseId !== "system" && `Case ${activity.caseId} · `}
                        {activity.user} · {formatDateTime(activity.timestamp)}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </SheetContent>
        </Sheet>
      </div>
    </DashboardLayout>
  );
}

export default function SLAMonitoringPage() {
  return (
    <Suspense fallback={<LoadingSkeleton />}>
      <SLAMonitoringContent />
    </Suspense>
  );
}
