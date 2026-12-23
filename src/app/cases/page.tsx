"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { DashboardLayout } from "@/components/DashboardLayout";
import {
  ListState,
  StatusBadge,
  formatDate,
  formatMoney,
  outstandingOf,
} from "@/components/cases/case-display";
import { AssignAgentControl } from "@/components/cases/assign-agent";
import {
  AllocationDialog,
  BatchResultsDialog,
  PriorityBadge,
  ProbabilityMeter,
  formatProbability,
  probabilityPercent,
} from "@/components/cases/engine-panels";
import { ImportCasesDialog } from "@/components/cases/import-dialog";
import { StatusActionButtons, StatusSelect } from "@/components/cases/status-actions";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  FileText,
  Filter,
  Search,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  User,
  MessageSquare,
  Download,
  CheckCheck,
  Phone,
  Mail,
  ChevronUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  UserPlus,
  Plus,
  ExternalLink,
  Clock,
  FileUp,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth/auth-context";
import { caseApi, type BatchReport } from "@/lib/data/case-api";
import { useAppData } from "@/lib/data/app-data-context";
import type { ArchivedCase, Case } from "@/lib/data/types";
import { canAllocate, type WorkflowActor } from "@/lib/workflow/case-workflow";
import { formatPercent } from "@/lib/format";

// Format date to relative time
const getRelativeTime = (date: Date): string => {
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffMins < 60) return `${diffMins} min ago`;
  if (diffHours < 24) return `${diffHours} hours ago`;
  if (diffDays < 7) return `${diffDays} days ago`;
  return date.toLocaleDateString();
};

// One table row: display values plus the case they come from.
type CaseItem = {
  id: string; // case number, shown in the table
  raw: Case;
  customer: string;
  overdueAmount: number;
  agingDays: number;
  dca: string;
  // Engine values: recovery probability 0–100 and priority score 0–100,
  // null until the case is scored.
  probability: number | null;
  priority: "critical" | "high" | "medium" | "low";
  priorityScore: number | null;
  slaStatus: string;
};

type SortKey = "overdueAmount" | "agingDays" | "priority" | "probability";
type SortDirection = "asc" | "desc";

const ITEMS_PER_PAGE = 5;
const ARCHIVE_PAGE_SIZE = 10;
// The active list opens with the engine's priority score, highest first.
const DEFAULT_SORT: { key: SortKey; direction: SortDirection } = { key: "priority", direction: "desc" };

export default function CasesPage() {
  const { data, isLoading, refresh, caseChanged, createCase } = useAppData();
  const { user } = useAuth();
  const actor: WorkflowActor | null = user
    ? { id: user.id, role: user.role, agencyId: user.agencyId ?? null }
    : null;
  const isAdmin = user?.role === "enterprise_admin";
  // Automation rule 2's review list (docs/PLAN.md section 6): a filter for
  // the DCA Manager.
  const isManager = user?.role === "dca_manager";

  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [expandedRow, setExpandedRow] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("all");
  const [slaFilter, setSlaFilter] = useState("all");
  const [reviewOnly, setReviewOnly] = useState(false);
  const [sortConfig, setSortConfig] = useState<{ key: SortKey; direction: SortDirection } | null>(DEFAULT_SORT);
  const [currentPage, setCurrentPage] = useState(1);
  const [isAllocationDialogOpen, setIsAllocationDialogOpen] = useState(false);

  // Batch auto-allocation (admin): cases ticked in the table, and the report.
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [batchRunning, setBatchRunning] = useState<"all" | "selected" | null>(null);
  const [batchReport, setBatchReport] = useState<BatchReport | null>(null);

  const [isImportDialogOpen, setIsImportDialogOpen] = useState(false);

  // Create Case modal state
  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [createForm, setCreateForm] = useState({
    customerId: "",
    originalAmount: "",
    overdueAmount: "",
    notes: "",
  });

  // Archived (closed) cases for the "Completed Cases" list: the latest
  // ARCHIVE_PAGE_SIZE first, one page at a time from the server.
  const [archived, setArchived] = useState<ArchivedCase[] | null>(null);
  const [archiveTotal, setArchiveTotal] = useState(0);
  const [archivePage, setArchivePage] = useState(1);
  const [archiveError, setArchiveError] = useState<string | null>(null);

  const loadArchive = useCallback(async () => {
    setArchiveError(null);
    const result = await caseApi.archive(archivePage, ARCHIVE_PAGE_SIZE);
    if (result.ok) {
      setArchived(result.data.archived);
      setArchiveTotal(result.data.total);
    } else {
      setArchiveError(result.error);
    }
  }, [archivePage]);

  // Reload the page shown when the cases change (a close adds a row) or the
  // page changes.
  useEffect(() => {
    if (data) void loadArchive();
  }, [data, loadArchive]);
  const archivePages = Math.max(1, Math.ceil(archiveTotal / ARCHIVE_PAGE_SIZE));

  const cases: CaseItem[] = useMemo(
    () =>
      (data?.cases ?? []).map((c) => ({
        id: c.caseNumber,
        raw: c,
        customer: c.customer?.name || "Unknown Customer",
        overdueAmount: parseFloat(c.overdueAmount),
        agingDays: c.agingDays,
        dca: c.dcaAgency?.agencyName || "Unassigned",
        probability: probabilityPercent(c.recoveryProbability),
        priority: c.priority,
        priorityScore: c.priorityScore,
        slaStatus: c.slaStatus?.toLowerCase().replace("_", "-") || "on-track",
      })),
    [data?.cases]
  );

  // Until a row is clicked, the panel shows the highest-priority case.
  const selectedCase: Case | null =
    data?.cases.find((c) => c.id === selectedCaseId) ??
    [...(data?.cases ?? [])].sort((a, b) => (b.priorityScore ?? -1) - (a.priorityScore ?? -1))[0] ??
    null;

  // Filter and sort cases
  const filteredAndSortedCases = useMemo(() => {
    let filtered = [...cases];

    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase();
      filtered = filtered.filter(
        (c) =>
          c.id.toLowerCase().includes(query) ||
          c.customer.toLowerCase().includes(query) ||
          c.dca.toLowerCase().includes(query)
      );
    }
    if (priorityFilter !== "all") {
      filtered = filtered.filter((c) => c.priority === priorityFilter);
    }
    if (slaFilter !== "all") {
      filtered = filtered.filter((c) => c.slaStatus === slaFilter);
    }
    if (reviewOnly) {
      filtered = filtered.filter((c) => c.raw.reviewFlaggedAt !== null);
    }
    if (sortConfig) {
      // Unscored cases (null) sort as -1, so they come last when descending.
      filtered.sort((a, b) => {
        let aVal: number = (a[sortConfig.key] as number | null) ?? -1;
        let bVal: number = (b[sortConfig.key] as number | null) ?? -1;
        if (sortConfig.key === "priority") {
          aVal = a.priorityScore ?? -1;
          bVal = b.priorityScore ?? -1;
        }
        const order = sortConfig.direction === "asc" ? aVal - bVal : bVal - aVal;
        return order !== 0 ? order : a.id.localeCompare(b.id);
      });
    }
    return filtered;
  }, [cases, searchQuery, priorityFilter, slaFilter, reviewOnly, sortConfig]);

  // Pagination
  const totalPages = Math.ceil(filteredAndSortedCases.length / ITEMS_PER_PAGE);
  const paginatedCases = useMemo(() => {
    const start = (currentPage - 1) * ITEMS_PER_PAGE;
    return filteredAndSortedCases.slice(start, start + ITEMS_PER_PAGE);
  }, [filteredAndSortedCases, currentPage]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, priorityFilter, slaFilter, reviewOnly]);

  const handleSort = (key: SortKey) => {
    setSortConfig((prev) => {
      if (prev?.key === key) {
        return { key, direction: prev.direction === "asc" ? "desc" : "asc" };
      }
      return { key, direction: "desc" };
    });
  };

  // Export to CSV
  const exportToCSV = () => {
    const headers = ["Case ID", "Customer", "Amount", "Aging Days", "DCA", "Recovery Probability", "Priority", "Priority Score", "SLA Status", "Case Status"];
    const rows = filteredAndSortedCases.map((c) => [
      c.id,
      `"${c.customer.replace(/"/g, '""')}"`,
      c.overdueAmount,
      c.agingDays,
      `"${c.dca.replace(/"/g, '""')}"`,
      c.probability === null ? "" : formatPercent(c.probability),
      c.priority,
      c.priorityScore ?? "",
      c.slaStatus,
      c.raw.status,
    ]);

    const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);

    const a = document.createElement("a");
    a.href = url;
    a.download = `cases_export_${new Date().toISOString().split("T")[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);

    toast.success(`Exported ${filteredAndSortedCases.length} cases to CSV`);
  };

  // After a status change, contact, payment or allocation anywhere on the
  // page: the row and the panel show the returned case at once; the shared
  // data reloads in the background.
  const onCaseChanged = useCallback(
    (updated?: Case) => {
      caseChanged(updated);
    },
    [caseChanged]
  );

  // Batch auto-allocation (admin): every unassigned case, or the ticked
  // ones (cases that are not unassigned are skipped by the server).
  const unassignedCount = cases.filter((c) => c.raw.status === "unassigned").length;
  const runBatch = async (which: "all" | "selected") => {
    setBatchRunning(which);
    const result = await caseApi.batchAllocate(which === "selected" ? [...checkedIds] : undefined);
    setBatchRunning(null);
    if (!result.ok) {
      toast.error("Auto-allocation failed", { description: result.error });
      return;
    }
    setBatchReport(result.data);
    setCheckedIds(new Set());
    await refresh();
  };

  const toggleChecked = (id: string) =>
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const pageIds = paginatedCases.map((c) => c.raw.id);
  const pageChecked = pageIds.length > 0 && pageIds.every((id) => checkedIds.has(id));
  const togglePage = () =>
    setCheckedIds((prev) => {
      const next = new Set(prev);
      for (const id of pageIds) {
        if (pageChecked) next.delete(id);
        else next.add(id);
      }
      return next;
    });

  const handleCreateCase = async () => {
    if (!createForm.customerId) {
      toast.error("Please select a customer");
      return;
    }
    if (!createForm.originalAmount || !createForm.overdueAmount) {
      toast.error("Please enter amount details");
      return;
    }

    setIsCreating(true);
    const result = await createCase({
      customerId: createForm.customerId,
      originalAmount: parseFloat(createForm.originalAmount),
      overdueAmount: parseFloat(createForm.overdueAmount),
      notes: createForm.notes || undefined,
    });
    setIsCreating(false);

    if (result.success) {
      toast.success("Case created successfully", {
        description: `Case ${result.case?.caseNumber} has been created`,
      });
      setIsCreateDialogOpen(false);
      setCreateForm({
        customerId: "",
        originalAmount: "",
        overdueAmount: "",
        notes: "",
      });
    } else {
      toast.error("Could not create the case", { description: result.error });
    }
  };

  const getSortIcon = (key: SortKey) => {
    if (sortConfig?.key !== key) return null;
    return sortConfig.direction === "asc" ? (
      <ChevronUp className="h-3 w-3 ml-1" />
    ) : (
      <ChevronDown className="h-3 w-3 ml-1" />
    );
  };

  const getSlaStatusBadge = (status: string) => {
    const configs = {
      "on-track": { style: "bg-emerald-50 text-emerald-600 border-emerald-100", icon: CheckCircle2 },
      "at-risk": { style: "bg-amber-50 text-amber-600 border-amber-100", icon: AlertTriangle },
      breached: { style: "bg-rose-50 text-rose-600 border-rose-100", icon: XCircle },
    };
    return configs[status as keyof typeof configs] || configs["on-track"];
  };

  const toggleRow = (id: string) => {
    setExpandedRow(expandedRow === id ? null : id);
  };

  const showAllocate = !!selectedCase && !!actor && canAllocate(selectedCase, actor);
  const tableLoading = isLoading && !data;

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-foreground">Case Management</h1>
            <p className="text-sm text-muted-foreground">
              {isAdmin
                ? "Manage and track all overdue account cases across DCAs"
                : user?.role === "dca_agent"
                  ? "The cases assigned to you"
                  : "Your agency's cases"}
            </p>
          </div>
          <div className="flex gap-3">
            {isAdmin && (
              <>
                <Button
                  variant="outline"
                  onClick={() => runBatch("all")}
                  disabled={!!batchRunning || unassignedCount === 0}
                  title={unassignedCount === 0 ? "No unassigned cases" : "Allocate every unassigned case to its best-fit agency"}
                >
                  <Sparkles className="mr-2 h-4 w-4" />
                  {batchRunning === "all" ? "Allocating..." : `Auto-allocate unassigned (${unassignedCount})`}
                </Button>
                <Button className="bg-primary hover:bg-primary/90" onClick={() => setIsCreateDialogOpen(true)}>
                  <Plus className="mr-2 h-4 w-4" />
                  Create Case
                </Button>
                <Button variant="outline" onClick={() => setIsImportDialogOpen(true)}>
                  <FileUp className="mr-2 h-4 w-4" />
                  Import CSV
                </Button>
              </>
            )}
            <Button variant="outline" onClick={exportToCSV} disabled={filteredAndSortedCases.length === 0}>
              <Download className="mr-2 h-4 w-4" />
              Export ({filteredAndSortedCases.length})
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 bg-white p-4 rounded-xl border border-border shadow-sm">
          <div className="relative flex-1 min-w-[300px]">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              placeholder="Search by Case ID, Customer, or DCA..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="h-10 w-full rounded-lg border border-border bg-slate-50 pl-10 pr-4 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary/50 transition-all"
            />
          </div>
          <div className="flex items-center gap-3">
            <Select value={priorityFilter} onValueChange={setPriorityFilter}>
              <SelectTrigger className="w-[140px] bg-white border-border">
                <SelectValue placeholder="Priority" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Priorities</SelectItem>
                <SelectItem value="critical">Critical</SelectItem>
                <SelectItem value="high">High</SelectItem>
                <SelectItem value="medium">Medium</SelectItem>
                <SelectItem value="low">Low</SelectItem>
              </SelectContent>
            </Select>
            <Select value={slaFilter} onValueChange={setSlaFilter}>
              <SelectTrigger className="w-[140px] bg-white border-border">
                <SelectValue placeholder="SLA Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All SLAs</SelectItem>
                <SelectItem value="on-track">On Track</SelectItem>
                <SelectItem value="at-risk">At Risk</SelectItem>
                <SelectItem value="breached">Breached</SelectItem>
              </SelectContent>
            </Select>
            {isManager && (
              <Button
                variant={reviewOnly ? "default" : "outline"}
                className={reviewOnly ? "" : "bg-white border-border"}
                aria-pressed={reviewOnly}
                onClick={() => setReviewOnly((on) => !on)}
              >
                Review ({cases.filter((c) => c.raw.reviewFlaggedAt !== null).length})
              </Button>
            )}
            <Button
              variant="outline"
              size="icon"
              className="border-border hover:bg-slate-50"
              aria-label="Clear filters"
              onClick={() => {
                setSearchQuery("");
                setPriorityFilter("all");
                setSlaFilter("all");
                setReviewOnly(false);
                setSortConfig(DEFAULT_SORT);
              }}
            >
              <Filter className="h-4 w-4 text-muted-foreground" />
            </Button>
          </div>
        </div>

        {isAdmin && checkedIds.size > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/20 bg-primary/5 px-4 py-3">
            <p className="text-sm">
              <span className="font-semibold">{checkedIds.size}</span> case{checkedIds.size === 1 ? "" : "s"} selected.{" "}
              <span className="text-muted-foreground">Only unassigned ones are auto-allocated; the rest are skipped.</span>
            </p>
            <div className="flex gap-2">
              <Button variant="ghost" size="sm" onClick={() => setCheckedIds(new Set())} disabled={!!batchRunning}>
                Clear
              </Button>
              <Button size="sm" onClick={() => runBatch("selected")} disabled={!!batchRunning}>
                <Sparkles className="mr-1 h-4 w-4" />
                {batchRunning === "selected" ? "Allocating..." : "Auto-allocate selected"}
              </Button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 p-4" style={{ backgroundColor: "#76ABDF" }}>
          <Card className="xl:col-span-2 bg-white border-border shadow-sm overflow-hidden">
            <CardHeader className="border-b border-border bg-secondary/10 pb-4">
              <div className="flex items-center justify-between">
                <CardTitle className="text-lg font-bold flex items-center gap-2">
                  <FileText className="h-5 w-5 text-primary" />
                  Active Recovery Cases
                </CardTitle>
                <Badge variant="secondary" className="bg-primary/10 text-primary border-none font-bold">
                  {filteredAndSortedCases.length} Total Cases
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader className="bg-slate-50">
                  <TableRow className="border-border hover:bg-transparent">
                    {isAdmin && (
                      <TableHead className="w-8 py-4">
                        <Checkbox checked={pageChecked} onCheckedChange={togglePage} aria-label="Select the cases on this page" />
                      </TableHead>
                    )}
                    <TableHead className="text-muted-foreground font-bold text-[10px] uppercase tracking-wider py-4">Case ID</TableHead>
                    <TableHead className="text-muted-foreground font-bold text-[10px] uppercase tracking-wider py-4">Customer</TableHead>
                    <TableHead
                      className="text-muted-foreground font-bold text-[10px] uppercase tracking-wider py-4 text-right cursor-pointer hover:text-primary"
                      onClick={() => handleSort("overdueAmount")}
                    >
                      <span className="flex items-center justify-end">
                        Amount {getSortIcon("overdueAmount")}
                      </span>
                    </TableHead>
                    <TableHead
                      className="text-muted-foreground font-bold text-[10px] uppercase tracking-wider py-4 text-center cursor-pointer hover:text-primary"
                      onClick={() => handleSort("agingDays")}
                    >
                      <span className="flex items-center justify-center">
                        Aging {getSortIcon("agingDays")}
                      </span>
                    </TableHead>
                    <TableHead className="text-muted-foreground font-bold text-[10px] uppercase tracking-wider py-4">Agency</TableHead>
                    <TableHead
                      className="text-muted-foreground font-bold text-[10px] uppercase tracking-wider py-4 text-center cursor-pointer hover:text-primary"
                      onClick={() => handleSort("probability")}
                      title="Engine's chance of recovery"
                    >
                      <span className="flex items-center justify-center">
                        Recovery {getSortIcon("probability")}
                      </span>
                    </TableHead>
                    <TableHead
                      className="text-muted-foreground font-bold text-[10px] uppercase tracking-wider py-4 text-center cursor-pointer hover:text-primary"
                      onClick={() => handleSort("priority")}
                    >
                      <span className="flex items-center justify-center">
                        Priority {getSortIcon("priority")}
                      </span>
                    </TableHead>
                    <TableHead className="text-muted-foreground font-bold text-[10px] uppercase tracking-wider py-4 text-center">SLA</TableHead>
                    <TableHead className="text-muted-foreground font-bold text-[10px] uppercase tracking-wider py-4 text-center">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {tableLoading &&
                    Array.from({ length: ITEMS_PER_PAGE }, (_, i) => (
                      <TableRow key={`loading-${i}`} className="border-border">
                        <TableCell colSpan={isAdmin ? 10 : 9} className="py-3">
                          <Skeleton className="h-8 w-full" />
                        </TableCell>
                      </TableRow>
                    ))}
                  {!tableLoading && paginatedCases.length === 0 && (
                    <TableRow className="border-border hover:bg-transparent">
                      <TableCell colSpan={isAdmin ? 10 : 9} className="py-12 text-center text-sm text-muted-foreground">
                        {cases.length === 0
                          ? user?.role === "dca_agent"
                            ? "No cases are assigned to you yet."
                            : "No cases yet."
                          : "No cases match your filters."}
                      </TableCell>
                    </TableRow>
                  )}
                  {paginatedCases.map((caseItem) => {
                    const sla = getSlaStatusBadge(caseItem.slaStatus);
                    const SlaIcon = sla.icon;
                    const isSelected = selectedCase?.id === caseItem.raw.id;
                    return (
                      <TableRow
                        key={caseItem.raw.id}
                        className={`border-border cursor-pointer transition-colors hover:bg-slate-50 ${isSelected ? "bg-sky-50/50" : ""}`}
                        onClick={() => setSelectedCaseId(caseItem.raw.id)}
                      >
                        {isAdmin && (
                          <TableCell className="py-4" onClick={(e) => e.stopPropagation()}>
                            <Checkbox
                              checked={checkedIds.has(caseItem.raw.id)}
                              onCheckedChange={() => toggleChecked(caseItem.raw.id)}
                              aria-label={`Select ${caseItem.id}`}
                            />
                          </TableCell>
                        )}
                        <TableCell className="font-bold text-primary py-4 text-xs">
                          <Link
                            href={`/cases/${caseItem.raw.id}`}
                            className="hover:underline"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {caseItem.id}
                          </Link>
                          {caseItem.raw.reviewFlaggedAt && (
                            <Badge
                              variant="outline"
                              className="ml-2 text-[9px] font-bold bg-amber-50 text-amber-700 border-amber-200"
                              title={caseItem.raw.reviewReason ?? "On the review list"}
                            >
                              Review
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell className="font-bold text-foreground py-4 text-xs">{caseItem.customer}</TableCell>
                        <TableCell className="text-right font-bold text-foreground py-4 text-xs">
                          {formatMoney(caseItem.overdueAmount)}
                        </TableCell>
                        <TableCell className="text-center py-4">
                          <span className={`text-xs font-bold ${caseItem.agingDays > 60 ? "text-rose-600" : caseItem.agingDays > 30 ? "text-amber-600" : "text-emerald-600"}`}>
                            {caseItem.agingDays}d
                          </span>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground font-semibold py-4">{caseItem.dca}</TableCell>
                        <TableCell className="text-center py-4">
                          <ProbabilityMeter value={caseItem.raw.recoveryProbability} />
                        </TableCell>
                        <TableCell className="text-center py-4">
                          <PriorityBadge priority={caseItem.priority} score={caseItem.priorityScore} />
                        </TableCell>
                        <TableCell className="text-center py-4">
                          <Badge variant="outline" className={`text-[9px] font-bold uppercase tracking-tighter ${sla.style}`}>
                            <SlaIcon className="mr-1 h-3 w-3" />
                            {caseItem.slaStatus.replace("-", " ")}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-center py-4" onClick={(e) => e.stopPropagation()}>
                          <StatusSelect c={caseItem.raw} onChanged={onCaseChanged} />
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>

              {totalPages > 1 && (
                <div className="flex items-center justify-between px-4 py-3 border-t border-border bg-slate-50/50">
                  <p className="text-xs text-muted-foreground">
                    Showing {(currentPage - 1) * ITEMS_PER_PAGE + 1} to {Math.min(currentPage * ITEMS_PER_PAGE, filteredAndSortedCases.length)} of {filteredAndSortedCases.length}
                  </p>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={currentPage === 1}
                      onClick={() => setCurrentPage((p) => p - 1)}
                      className="h-8 px-2"
                    >
                      <ChevronLeft className="h-4 w-4" />
                      Prev
                    </Button>
                    <div className="flex items-center gap-1">
                      {Array.from({ length: totalPages }, (_, i) => i + 1).map((page) => (
                        <Button
                          key={page}
                          variant={currentPage === page ? "default" : "outline"}
                          size="sm"
                          onClick={() => setCurrentPage(page)}
                          className="h-8 w-8 p-0"
                        >
                          {page}
                        </Button>
                      ))}
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={currentPage === totalPages}
                      onClick={() => setCurrentPage((p) => p + 1)}
                      className="h-8 px-2"
                    >
                      Next
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          <div className="space-y-4">
            <Card className="bg-white border-primary/10 shadow-md ring-1 ring-primary/5">
              <CardHeader className="pb-3 border-b border-border bg-secondary/10">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm font-bold flex items-center gap-2">
                    <User className="h-4 w-4 text-primary" />
                    Selected Case Details
                  </CardTitle>
                  {selectedCase && (
                    <Badge variant="outline" className="font-mono text-[10px] bg-primary/5 text-primary border-primary/20">
                      {selectedCase.caseNumber}
                    </Badge>
                  )}
                </div>
              </CardHeader>
              <CardContent className="p-5 space-y-6">
                {tableLoading ? (
                  <div className="space-y-3">
                    <Skeleton className="h-10 w-full" />
                    <Skeleton className="h-16 w-full" />
                    <Skeleton className="h-10 w-full" />
                  </div>
                ) : !selectedCase ? (
                  <p className="py-8 text-center text-sm text-muted-foreground">Select a case to see its details.</p>
                ) : (
                  <SelectedCasePanel
                    c={selectedCase}
                    showAllocate={showAllocate}
                    onAllocate={() => setIsAllocationDialogOpen(true)}
                    onChanged={onCaseChanged}
                  />
                )}
              </CardContent>
            </Card>
          </div>
        </div>

        {/* Completed (archived) cases */}
        <Card className="bg-white border-border shadow-sm overflow-hidden">
          <CardHeader className="border-b border-border bg-emerald-50/50 pb-4">
            <div className="flex items-center justify-between">
              <CardTitle className="text-lg font-bold flex items-center gap-2">
                <CheckCheck className="h-5 w-5 text-emerald-600" />
                Completed Cases
              </CardTitle>
              <Badge variant="secondary" className="bg-emerald-100 text-emerald-700 border-emerald-200 font-bold">
                {archiveTotal} Cleared
              </Badge>
            </div>
          </CardHeader>
          <CardContent className={archived && archived.length > 0 ? "p-0" : "p-4"}>
            <ListState
              loading={archived === null && !archiveError}
              error={archiveError}
              empty={(archived ?? []).length === 0}
              emptyText="No closed cases yet. A case appears here when an admin closes it after it is resolved."
              onRetry={loadArchive}
            >
              <Table>
                <TableHeader className="bg-slate-50">
                  <TableRow className="border-border hover:bg-transparent">
                    <TableHead className="text-muted-foreground font-bold text-[10px] uppercase tracking-wider py-4">Case ID</TableHead>
                    <TableHead className="text-muted-foreground font-bold text-[10px] uppercase tracking-wider py-4">Customer Name</TableHead>
                    <TableHead className="text-muted-foreground font-bold text-[10px] uppercase tracking-wider py-4">DCA Handled</TableHead>
                    <TableHead className="text-muted-foreground font-bold text-[10px] uppercase tracking-wider py-4 text-center">Recovered</TableHead>
                    <TableHead className="text-muted-foreground font-bold text-[10px] uppercase tracking-wider py-4 text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(archived ?? []).map((row) => (
                    <React.Fragment key={row.id}>
                      <TableRow className="border-border hover:bg-slate-50 transition-colors">
                        <TableCell className="font-bold text-emerald-600 py-4 text-xs">{row.caseNumber}</TableCell>
                        <TableCell className="font-bold text-foreground py-4 text-xs">{row.customerName ?? "—"}</TableCell>
                        <TableCell className="text-xs text-muted-foreground font-semibold py-4">{row.dcaAgencyName ?? "—"}</TableCell>
                        <TableCell className="text-center py-4">
                          <Badge variant="outline" className="text-[10px] font-bold bg-emerald-50 text-emerald-600 border-emerald-100">
                            {formatPercent(Number(row.recoveryPercentage ?? 0))}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right py-4">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => toggleRow(row.id)}
                            className="text-xs font-bold text-primary hover:text-primary hover:bg-primary/10"
                          >
                            {expandedRow === row.id ? "Hide" : "View Details"}
                          </Button>
                        </TableCell>
                      </TableRow>
                      {expandedRow === row.id && (
                        <TableRow>
                          <TableCell colSpan={5} className="p-4 bg-emerald-50/30 border-b border-emerald-100">
                            <div className="p-4 rounded-lg bg-white border border-emerald-100 shadow-sm">
                              <p className="text-xs font-bold text-emerald-600 uppercase tracking-wider mb-3 flex items-center gap-2">
                                <CheckCheck className="h-4 w-4" /> Payment Details
                              </p>
                              <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
                                <Detail label="Original Amount" value={formatMoney(row.originalAmount)} />
                                <Detail label="Recovered" value={formatMoney(row.recoveredAmount)} tone="text-emerald-600" />
                                <Detail label="Closed" value={formatDate(row.closedAt)} />
                                <Detail label="Days to close" value={row.totalDays === null ? "—" : String(row.totalDays)} />
                              </div>
                              <div className="mt-3 pt-3 border-t border-border">
                                <p className="text-xs text-emerald-600 font-semibold flex items-center gap-1">
                                  <CheckCheck className="h-3 w-3" />
                                  {row.resolutionType === "full_payment" ? "Fully paid" : "Closed on a negotiated settlement"}
                                </p>
                              </div>
                            </div>
                          </TableCell>
                        </TableRow>
                      )}
                    </React.Fragment>
                  ))}
                </TableBody>
              </Table>
              {archiveTotal > ARCHIVE_PAGE_SIZE && (
                <div className="flex items-center justify-between border-t border-border bg-slate-50/50 px-4 py-3">
                  <p className="text-xs text-muted-foreground">
                    Showing {(archivePage - 1) * ARCHIVE_PAGE_SIZE + 1} to{" "}
                    {Math.min(archivePage * ARCHIVE_PAGE_SIZE, archiveTotal)} of {archiveTotal}, latest first
                  </p>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 px-2"
                      disabled={archivePage === 1}
                      onClick={() => {
                        setExpandedRow(null);
                        setArchivePage((p) => p - 1);
                      }}
                    >
                      <ChevronLeft className="h-4 w-4" />
                      Prev
                    </Button>
                    <span className="text-xs font-semibold text-muted-foreground">
                      Page {archivePage} of {archivePages}
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 px-2"
                      disabled={archivePage >= archivePages}
                      onClick={() => {
                        setExpandedRow(null);
                        setArchivePage((p) => p + 1);
                      }}
                    >
                      Next
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              )}
            </ListState>
          </CardContent>
        </Card>

        {/* Allocation dialog (admin): auto, override with a reason, unassign */}
        {selectedCase && showAllocate && (
          <AllocationDialog
            c={selectedCase}
            open={isAllocationDialogOpen}
            onOpenChange={setIsAllocationDialogOpen}
            onDone={onCaseChanged}
          />
        )}
        <BatchResultsDialog report={batchReport} onOpenChange={(open) => !open && setBatchReport(null)} />

        {isAdmin && (
          <ImportCasesDialog open={isImportDialogOpen} onOpenChange={setIsImportDialogOpen} onImported={refresh} />
        )}

        {/* Create Case Modal (admin) */}
        <Dialog open={isCreateDialogOpen} onOpenChange={setIsCreateDialogOpen}>
          <DialogContent className="sm:max-w-[500px]">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Plus className="h-5 w-5 text-primary" />
                Create New Case
              </DialogTitle>
              <DialogDescription>
                Create a new debt collection case. All fields marked with * are required.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4 pt-4">
              <div className="space-y-2">
                <Label htmlFor="customer">Customer *</Label>
                <Select
                  value={createForm.customerId}
                  onValueChange={(value) => setCreateForm((prev) => ({ ...prev, customerId: value }))}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select a customer" />
                  </SelectTrigger>
                  <SelectContent>
                    {data?.customers?.map((customer) => (
                      <SelectItem key={customer.id} value={customer.id}>
                        {customer.name} {customer.email ? `(${customer.email})` : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="originalAmount">Original Amount (₹) *</Label>
                  <Input
                    id="originalAmount"
                    type="number"
                    placeholder="e.g., 100000"
                    value={createForm.originalAmount}
                    onChange={(e) => setCreateForm((prev) => ({ ...prev, originalAmount: e.target.value }))}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="overdueAmount">Overdue Amount (₹) *</Label>
                  <Input
                    id="overdueAmount"
                    type="number"
                    placeholder="e.g., 75000"
                    value={createForm.overdueAmount}
                    onChange={(e) => setCreateForm((prev) => ({ ...prev, overdueAmount: e.target.value }))}
                  />
                </div>
              </div>

              <p className="rounded-lg border border-border bg-slate-50 p-3 text-xs text-muted-foreground">
                New cases start unassigned. The engine sets the recovery probability and priority; allocate the case
                afterwards, or use Auto-allocate.
              </p>

              <div className="space-y-2">
                <Label htmlFor="notes">Notes</Label>
                <Textarea
                  id="notes"
                  placeholder="Add any additional notes about this case..."
                  value={createForm.notes}
                  onChange={(e) => setCreateForm((prev) => ({ ...prev, notes: e.target.value }))}
                  rows={3}
                />
              </div>

              <div className="flex gap-3 pt-4">
                <Button variant="outline" className="flex-1" onClick={() => setIsCreateDialogOpen(false)} disabled={isCreating}>
                  Cancel
                </Button>
                <Button
                  className="flex-1"
                  onClick={handleCreateCase}
                  disabled={isCreating || !createForm.customerId || !createForm.originalAmount || !createForm.overdueAmount}
                >
                  {isCreating ? (
                    "Creating..."
                  ) : (
                    <>
                      <Plus className="mr-2 h-4 w-4" />
                      Create Case
                    </>
                  )}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </DashboardLayout>
  );
}

function Detail({ label, value, tone = "text-foreground" }: { label: string; value: string; tone?: string }) {
  return (
    <div className="space-y-1">
      <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">{label}</p>
      <p className={`text-sm font-bold ${tone}`}>{value}</p>
    </div>
  );
}

// The selected case, from live data (was a hard-coded sample before Phase 3).
function SelectedCasePanel({
  c,
  showAllocate,
  onAllocate,
  onChanged,
}: {
  c: Case;
  showAllocate: boolean;
  onAllocate: () => void;
  onChanged: (updated?: Case) => void;
}) {
  return (
    <>
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <StatusBadge status={c.status} />
          <PriorityBadge priority={c.priority} score={c.priorityScore} className="text-[10px]" />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <Detail label="Customer Name" value={c.customer?.name ?? "—"} />
          <Detail label="Assigned Agency" value={c.dcaAgency?.agencyName ?? "Unassigned"} />
        </div>

        {(c.customer?.phone || c.customer?.email) && (
          <div className="flex items-center gap-2 p-3 rounded-lg bg-slate-50 border border-border">
            {c.customer?.phone && (
              <a
                href={`tel:${c.customer.phone}`}
                className="flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-100 text-emerald-700 hover:bg-emerald-200 transition-colors"
              >
                <Phone className="h-4 w-4" />
                <span className="text-xs font-bold">Call</span>
              </a>
            )}
            {c.customer?.email && (
              <a
                href={`mailto:${c.customer.email}?subject=Regarding Case ${c.caseNumber}`}
                className="flex items-center gap-2 px-3 py-2 rounded-lg bg-blue-100 text-blue-700 hover:bg-blue-200 transition-colors"
              >
                <Mail className="h-4 w-4" />
                <span className="text-xs font-bold">Email</span>
              </a>
            )}
          </div>
        )}

        <div className="grid grid-cols-3 gap-3">
          <Detail label="Overdue" value={formatMoney(c.overdueAmount)} tone="text-rose-600" />
          <Detail label="Paid" value={formatMoney(c.paidAmount)} tone="text-emerald-600" />
          <Detail label="Outstanding" value={formatMoney(outstandingOf(c))} />
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Detail label="Aging Days" value={`${c.agingDays} Days`} />
          <Detail label="Contact Attempts" value={String(c.contactAttempts)} />
          <Detail label="Recovery" value={formatProbability(c.recoveryProbability)} />
        </div>

        <div className="space-y-1 p-3 rounded-xl bg-slate-50 border border-border">
          <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider mb-2 flex items-center gap-1">
            <MessageSquare className="h-3 w-3 text-primary" /> Case Notes
          </p>
          <p className="text-xs text-foreground leading-relaxed font-medium whitespace-pre-wrap">
            {c.notes || "No notes on this case."}
          </p>
          <p className="text-[9px] text-muted-foreground mt-3 italic flex items-center gap-1 font-semibold">
            <Clock className="h-2.5 w-2.5" /> Updated {getRelativeTime(new Date(c.updatedAt))}
          </p>
        </div>
      </div>

      <div className="space-y-3">
        <StatusActionButtons c={c} onChanged={onChanged} />
        <AssignAgentControl c={c} onChanged={onChanged} />
        <div className="flex gap-2">
          <Button asChild variant="outline" className="flex-1 text-[10px] font-bold uppercase tracking-wider h-9">
            <Link href={`/cases/${c.id}`}>
              <ExternalLink className="h-3 w-3 mr-1" />
              Open case
            </Link>
          </Button>
          {showAllocate && (
            <Button className="flex-1 bg-primary hover:bg-primary/90 text-[10px] font-bold uppercase tracking-wider h-9" onClick={onAllocate}>
              <UserPlus className="h-3 w-3 mr-1" />
              {c.dcaAgencyId ? "Re-allocate" : "Allocate"}
            </Button>
          )}
        </div>
      </div>
    </>
  );
}
