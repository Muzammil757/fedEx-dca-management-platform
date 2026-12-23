"use client";

// Cases: docs/design/screens/Cases.html.

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { DashboardLayout } from "@/components/DashboardLayout";
import {
  ListState,
  STATUS_META,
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
  probabilityTone,
} from "@/components/cases/engine-panels";
import { ImportCasesDialog } from "@/components/cases/import-dialog";
import { StatusActionButtons } from "@/components/cases/status-actions";
import { MoreMenu } from "@/components/shared/more-menu";
import { CaseId, PageHeader, Panel } from "@/components/shared/page";
import { SlaStatus, Tag, WorkflowTag } from "@/components/shared/status";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ChevronDown, ChevronUp, Download, FileUp, Mail, Phone, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth/auth-context";
import { caseApi, type BatchReport } from "@/lib/data/case-api";
import { useAppData } from "@/lib/data/app-data-context";
import type { ArchivedCase, Case } from "@/lib/data/types";
import { canAllocate, type WorkflowActor } from "@/lib/workflow/case-workflow";
import { formatInr, formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";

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

const ITEMS_PER_PAGE = 10;
const ARCHIVE_PAGE_SIZE = 10;
// The active list opens with the engine's priority score, highest first.
const DEFAULT_SORT: { key: SortKey; direction: SortDirection } = { key: "priority", direction: "desc" };

export default function CasesPage() {
  const { data, isLoading, error: dataError, refresh, caseChanged, createCase } = useAppData();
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
        customer: c.customer?.name || "Unknown customer",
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

  const sortMark = (key: SortKey) => {
    if (sortConfig?.key !== key) return null;
    return sortConfig.direction === "asc" ? (
      <ChevronUp className="size-3.5" aria-hidden="true" />
    ) : (
      <ChevronDown className="size-3.5" aria-hidden="true" />
    );
  };
  const ariaSort = (key: SortKey): "ascending" | "descending" | "none" =>
    sortConfig?.key === key ? (sortConfig.direction === "asc" ? "ascending" : "descending") : "none";

  const toggleRow = (id: string) => {
    setExpandedRow(expandedRow === id ? null : id);
  };

  const showAllocate = !!selectedCase && !!actor && canAllocate(selectedCase, actor);
  const tableLoading = isLoading && !data;
  const loadFailed = !data && !isLoading && Boolean(dataError);
  const openCount = cases.length;
  const colCount = isAdmin ? 8 : 7;

  const sortHead = (k: SortKey, children: React.ReactNode, align: "left" | "right" = "left") => (
    <th scope="col" aria-sort={ariaSort(k)} className={cn("px-2 py-3 font-medium", align === "right" && "text-right")}>
      <button
        type="button"
        onClick={() => handleSort(k)}
        className={cn(
          "inline-flex min-h-8 cursor-pointer items-center gap-1 uppercase hover:text-ink",
          align === "right" && "flex-row-reverse"
        )}
      >
        {children}
        {sortMark(k)}
      </button>
    </th>
  );

  return (
    <DashboardLayout>
      <div className="flex flex-col gap-[18px]">
        <PageHeader
          title="Cases"
          description={
            tableLoading
              ? "Loading cases…"
              : `${openCount} open case${openCount === 1 ? "" : "s"}${
                  isAdmin ? "" : user?.role === "dca_agent" ? " assigned to you" : " for your agency"
                }, sorted by ${sortConfig?.key === "priority" || !sortConfig ? "priority" : sortConfig.key === "overdueAmount" ? "amount" : sortConfig.key === "agingDays" ? "age" : "recovery"}`
          }
          actions={
            <>
              {isAdmin && (
                <>
                  <Button variant="outline" className="max-sm:hidden" onClick={() => setIsImportDialogOpen(true)}>
                    <FileUp aria-hidden="true" /> Import CSV
                  </Button>
                  <Button
                    variant="outline"
                    className="max-sm:hidden"
                    onClick={() => runBatch("all")}
                    disabled={!!batchRunning || unassignedCount === 0}
                    title={unassignedCount === 0 ? "No unassigned cases" : "Allocate every unassigned case to its best-fit agency"}
                  >
                    {batchRunning === "all" ? "Allocating…" : `Auto-allocate unassigned (${unassignedCount})`}
                  </Button>
                </>
              )}
              <Button variant="outline" className="max-sm:hidden" onClick={exportToCSV} disabled={filteredAndSortedCases.length === 0}>
                <Download aria-hidden="true" /> Export ({filteredAndSortedCases.length})
              </Button>
              {isAdmin && (
                <Button className="max-sm:flex-1" onClick={() => setIsCreateDialogOpen(true)}>
                  <Plus aria-hidden="true" /> Create case
                </Button>
              )}
              <MoreMenu
                className={isAdmin ? undefined : "flex-1"}
                items={[
                  { label: "Import CSV", onSelect: () => setIsImportDialogOpen(true), hidden: !isAdmin },
                  {
                    label: batchRunning === "all" ? "Allocating…" : `Auto-allocate unassigned (${unassignedCount})`,
                    onSelect: () => void runBatch("all"),
                    disabled: !!batchRunning || unassignedCount === 0,
                    hidden: !isAdmin,
                  },
                  {
                    label: `Export (${filteredAndSortedCases.length})`,
                    onSelect: exportToCSV,
                    disabled: filteredAndSortedCases.length === 0,
                  },
                ]}
              />
            </>
          }
        />

        {/* Filters */}
        <div className="grid grid-cols-2 gap-2.5 sm:flex sm:flex-wrap sm:items-center">
          <div className="relative col-span-2 min-w-[min(100%,260px)] flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              type="text"
              aria-label="Search cases"
              placeholder="Search by case, customer or agency"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-9"
            />
          </div>
          <label className="flex min-w-0 items-center gap-2 text-[13px] text-muted-foreground">
            <span className="max-sm:sr-only">Priority</span>
            <Select value={priorityFilter} onValueChange={setPriorityFilter}>
              <SelectTrigger className="w-full sm:w-[150px]" aria-label="Priority filter">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Any priority</SelectItem>
                <SelectItem value="critical">Critical</SelectItem>
                <SelectItem value="high">High</SelectItem>
                <SelectItem value="medium">Medium</SelectItem>
                <SelectItem value="low">Low</SelectItem>
              </SelectContent>
            </Select>
          </label>
          <label className="flex min-w-0 items-center gap-2 text-[13px] text-muted-foreground">
            <span className="max-sm:sr-only">SLA</span>
            <Select value={slaFilter} onValueChange={setSlaFilter}>
              <SelectTrigger className="w-full sm:w-[150px]" aria-label="SLA filter">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Any status</SelectItem>
                <SelectItem value="on-track">On track</SelectItem>
                <SelectItem value="at-risk">At risk</SelectItem>
                <SelectItem value="breached">Breached</SelectItem>
              </SelectContent>
            </Select>
          </label>
          {isManager && (
            <Button
              variant={reviewOnly ? "default" : "outline"}
              aria-pressed={reviewOnly}
              onClick={() => setReviewOnly((on) => !on)}
            >
              Review ({cases.filter((c) => c.raw.reviewFlaggedAt !== null).length})
            </Button>
          )}
          <Button
            variant="ghost"
            className="max-sm:col-span-2 max-sm:justify-self-end"
            onClick={() => {
              setSearchQuery("");
              setPriorityFilter("all");
              setSlaFilter("all");
              setReviewOnly(false);
              setSortConfig(DEFAULT_SORT);
            }}
          >
            Clear filters
          </Button>
        </div>

        {isAdmin && checkedIds.size > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-rec-border bg-rec-bg px-4 py-3 text-sm text-rec-fg">
            <p>
              <span className="font-semibold">{checkedIds.size}</span> case{checkedIds.size === 1 ? "" : "s"} selected. Only
              unassigned ones are auto-allocated; the rest are skipped.
            </p>
            <div className="flex gap-2">
              <Button variant="ghost" size="sm" onClick={() => setCheckedIds(new Set())} disabled={!!batchRunning}>
                Clear
              </Button>
              <Button size="sm" onClick={() => runBatch("selected")} disabled={!!batchRunning}>
                {batchRunning === "selected" ? "Allocating…" : `Auto-allocate selected (${checkedIds.size})`}
              </Button>
            </div>
          </div>
        )}

        <div className="flex flex-wrap gap-[18px]">
          {/* Case table */}
          <section aria-label="Open cases" className="flex min-w-0 flex-[999_1_640px] flex-col rounded-lg border border-border bg-panel">
            {loadFailed ? (
              <div className="p-5">
                <ErrorState message={`Cases could not be loaded. ${dataError}`} onRetry={() => void refresh()} />
              </div>
            ) : (
              <>
              <CaseCards
                loading={tableLoading}
                cases={paginatedCases}
                emptyText={
                  cases.length === 0
                    ? user?.role === "dca_agent"
                      ? "No cases are assigned to you yet."
                      : isAdmin
                        ? "No open cases. Create one or import a CSV."
                        : "Your agency has no open cases yet."
                    : "No cases match these filters."
                }
                selectable={isAdmin}
                checkedIds={checkedIds}
                onToggle={toggleChecked}
              />
              <div className="flex-1 max-sm:hidden">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="eyebrow text-left tracking-[0.04em] whitespace-nowrap">
                      {isAdmin && (
                        <th scope="col" className="w-7 py-3 pr-2 pl-[18px]">
                          <Checkbox checked={pageChecked} onCheckedChange={togglePage} aria-label="Select the cases on this page" />
                        </th>
                      )}
                      <th scope="col" className={cn("py-3 pr-2 font-medium", isAdmin ? "pl-2" : "pl-[18px]")}>Case</th>
                      <th scope="col" className="w-full px-2 py-3 font-medium">Customer</th>
                      {sortHead("overdueAmount", "Overdue", "right")}
                      {sortHead("probability", "Recovery")}
                      {sortHead("priority", "Priority")}
                      <th scope="col" className="px-2 py-3 font-medium">SLA</th>
                      <th scope="col" className="py-3 pr-[18px] pl-2 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tableLoading &&
                      Array.from({ length: ITEMS_PER_PAGE }, (_, i) => (
                        <tr key={`loading-${i}`} className="border-t border-divider">
                          <td colSpan={colCount} className="px-[18px] py-3">
                            <div className="h-9 animate-pulse rounded-md bg-divider" aria-hidden="true" />
                          </td>
                        </tr>
                      ))}
                    {!tableLoading && paginatedCases.length === 0 && (
                      <tr className="border-t border-divider">
                        <td colSpan={colCount} className="p-5">
                          <EmptyState>
                            {cases.length === 0
                              ? user?.role === "dca_agent"
                                ? "No cases are assigned to you yet."
                                : isAdmin
                                  ? "No open cases. Create one or import a CSV."
                                  : "Your agency has no open cases yet."
                              : "No cases match these filters."}
                          </EmptyState>
                        </td>
                      </tr>
                    )}
                    {paginatedCases.map((caseItem) => {
                      const isSelected = selectedCase?.id === caseItem.raw.id;
                      return (
                        <tr
                          key={caseItem.raw.id}
                          aria-selected={isSelected}
                          className={cn(
                            "cursor-pointer border-t border-divider whitespace-nowrap transition-colors hover:bg-selected/70",
                            isSelected && "bg-selected"
                          )}
                          onClick={() => setSelectedCaseId(caseItem.raw.id)}
                        >
                          {isAdmin && (
                            <td className="py-3 pr-2 pl-[18px]" onClick={(e) => e.stopPropagation()}>
                              <Checkbox
                                checked={checkedIds.has(caseItem.raw.id)}
                                onCheckedChange={() => toggleChecked(caseItem.raw.id)}
                                aria-label={`Select ${caseItem.id}`}
                              />
                            </td>
                          )}
                          <td className={cn("py-3 pr-2", isAdmin ? "pl-2" : "pl-[18px]")}>
                            <Link href={`/cases/${caseItem.raw.id}`} className="hover:underline" onClick={(e) => e.stopPropagation()}>
                              <CaseId>{caseItem.id}</CaseId>
                            </Link>
                            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                              {caseItem.agingDays} d overdue
                              {caseItem.raw.reviewFlaggedAt && (
                                <span title={caseItem.raw.reviewReason ?? "On the review list"}>
                                  <Tag tone="warning">Review</Tag>
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="max-w-0 px-2 py-3">
                            <div className="truncate" title={caseItem.customer}>{caseItem.customer}</div>
                            <div className="truncate text-xs text-muted-foreground" title={caseItem.dca}>{caseItem.dca}</div>
                          </td>
                          <td className="px-2 py-3 text-right tabular-nums" title={formatMoney(caseItem.overdueAmount)}>
                            {formatInr(caseItem.overdueAmount)}
                          </td>
                          <td className="px-2 py-3">
                            <ProbabilityMeter value={caseItem.raw.recoveryProbability} />
                          </td>
                          <td className="px-2 py-3 whitespace-nowrap">
                            <PriorityBadge priority={caseItem.priority} score={caseItem.priorityScore} />
                          </td>
                          <td className="px-2 py-3">
                            <SlaStatus status={caseItem.slaStatus} />
                          </td>
                          <td className="py-3 pr-[18px] pl-2">
                            <WorkflowTag>{STATUS_META[caseItem.raw.status]?.label ?? caseItem.raw.status}</WorkflowTag>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              </>
            )}

            {!tableLoading && !loadFailed && filteredAndSortedCases.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-divider px-[18px] py-3 text-[13px] text-muted-foreground">
                <span>
                  Showing {(currentPage - 1) * ITEMS_PER_PAGE + 1}–
                  {Math.min(currentPage * ITEMS_PER_PAGE, filteredAndSortedCases.length)} of {filteredAndSortedCases.length}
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
          </section>

          {/* Selected case */}
          <aside aria-label="Selected case" className="min-w-0 flex-[1_1_280px] max-sm:hidden lg:max-w-[340px]">
            <div className="sticky top-[86px] rounded-lg border border-border bg-panel p-5">
            {tableLoading ? (
              <LoadingState rows={4} rowClassName="h-12" label="Loading the selected case" />
            ) : loadFailed ? (
              <EmptyState>The case could not be loaded.</EmptyState>
            ) : !selectedCase ? (
              <EmptyState>Select a case to see its details.</EmptyState>
            ) : (
              <SelectedCasePanel
                c={selectedCase}
                showAllocate={showAllocate}
                onAllocate={() => setIsAllocationDialogOpen(true)}
                onChanged={onCaseChanged}
              />
            )}
            </div>
          </aside>
        </div>

        {/* Completed (archived) cases */}
        <Panel
          divided
          title="Completed cases"
          action={<span className="text-[13px] text-muted-foreground">{archiveTotal} closed</span>}
        >
          <div className={archived && archived.length > 0 ? "" : "p-5"}>
            <ListState
              loading={archived === null && !archiveError}
              error={archiveError}
              empty={(archived ?? []).length === 0}
              emptyText="No closed cases yet. A case appears here when an admin closes it after it is resolved."
              onRetry={loadArchive}
            >
              <div className="relative overflow-x-auto">
                <table className="w-full min-w-[640px] border-collapse text-sm">
                  <thead>
                    <tr className="eyebrow text-left tracking-[0.04em]">
                      <th scope="col" className="py-3 pr-2 pl-5 font-medium">Case</th>
                      <th scope="col" className="px-2 py-3 font-medium">Customer</th>
                      <th scope="col" className="px-2 py-3 font-medium">Agency</th>
                      <th scope="col" className="px-2 py-3 text-right font-medium">Recovered</th>
                      <th scope="col" className="py-3 pr-5 pl-2 text-right font-medium">
                        <span className="sr-only">Details</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {(archived ?? []).map((row) => (
                      <React.Fragment key={row.id}>
                        <tr className="border-t border-divider">
                          <td className="py-3 pr-2 pl-5"><CaseId>{row.caseNumber}</CaseId></td>
                          <td className="px-2 py-3">{row.customerName ?? "—"}</td>
                          <td className="px-2 py-3 text-muted-foreground">{row.dcaAgencyName ?? "—"}</td>
                          <td className="px-2 py-3 text-right tabular-nums">{formatPercent(Number(row.recoveryPercentage ?? 0))}</td>
                          <td className="py-2 pr-5 pl-2 text-right">
                            <Button variant="ghost" size="sm" aria-expanded={expandedRow === row.id} onClick={() => toggleRow(row.id)}>
                              {expandedRow === row.id ? "Hide" : "Details"}
                            </Button>
                          </td>
                        </tr>
                        {expandedRow === row.id && (
                          <tr className="bg-canvas">
                            <td colSpan={5} className="px-5 py-4">
                              <dl className="grid grid-cols-2 gap-4 md:grid-cols-4">
                                <Detail label="Original amount" value={formatMoney(row.originalAmount)} />
                                <Detail label="Recovered" value={formatMoney(row.recoveredAmount)} tone="text-success" />
                                <Detail label="Closed" value={formatDate(row.closedAt)} />
                                <Detail label="Days to close" value={row.totalDays === null ? "—" : String(row.totalDays)} />
                              </dl>
                              <p className="mt-3 border-t border-divider pt-3 text-[13px] text-muted-foreground">
                                {row.resolutionType === "full_payment" ? "Fully paid" : "Closed on a negotiated settlement"}
                              </p>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
              {archiveTotal > ARCHIVE_PAGE_SIZE && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-divider px-5 py-3 text-[13px] text-muted-foreground">
                  <span>
                    Showing {(archivePage - 1) * ARCHIVE_PAGE_SIZE + 1}–{Math.min(archivePage * ARCHIVE_PAGE_SIZE, archiveTotal)} of{" "}
                    {archiveTotal}, latest first
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={archivePage === 1}
                      onClick={() => {
                        setExpandedRow(null);
                        setArchivePage((p) => p - 1);
                      }}
                    >
                      Previous
                    </Button>
                    <span className="px-2 tabular-nums">
                      Page {archivePage} of {archivePages}
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={archivePage >= archivePages}
                      onClick={() => {
                        setExpandedRow(null);
                        setArchivePage((p) => p + 1);
                      }}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </ListState>
          </div>
        </Panel>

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

        {/* Create case (admin) */}
        <Dialog open={isCreateDialogOpen} onOpenChange={setIsCreateDialogOpen}>
          <DialogContent className="sm:max-w-[500px]">
            <DialogHeader>
              <DialogTitle>Create case</DialogTitle>
              <DialogDescription>Fields marked * are required.</DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="customer">
                  Customer <span className="text-danger">*</span>
                </Label>
                <Select
                  value={createForm.customerId}
                  onValueChange={(value) => setCreateForm((prev) => ({ ...prev, customerId: value }))}
                >
                  <SelectTrigger id="customer" className="w-full">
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

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="originalAmount">
                    Original amount (₹) <span className="text-danger">*</span>
                  </Label>
                  <Input
                    id="originalAmount"
                    type="number"
                    inputMode="decimal"
                    placeholder="e.g. 100000"
                    value={createForm.originalAmount}
                    onChange={(e) => setCreateForm((prev) => ({ ...prev, originalAmount: e.target.value }))}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="overdueAmount">
                    Overdue amount (₹) <span className="text-danger">*</span>
                  </Label>
                  <Input
                    id="overdueAmount"
                    type="number"
                    inputMode="decimal"
                    placeholder="e.g. 75000"
                    value={createForm.overdueAmount}
                    onChange={(e) => setCreateForm((prev) => ({ ...prev, overdueAmount: e.target.value }))}
                  />
                </div>
              </div>

              <p className="rounded-[10px] bg-canvas p-3 text-[13px] text-muted-foreground">
                New cases start unassigned. The engine sets the recovery probability and priority; allocate the case
                afterwards, or use Auto-allocate.
              </p>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="notes">Notes</Label>
                <Textarea
                  id="notes"
                  placeholder="Anything the agency should know about this case"
                  value={createForm.notes}
                  onChange={(e) => setCreateForm((prev) => ({ ...prev, notes: e.target.value }))}
                  rows={3}
                />
              </div>

              <div className="flex flex-col-reverse gap-2.5 border-t border-divider pt-4 sm:flex-row sm:justify-end">
                <Button variant="ghost" onClick={() => setIsCreateDialogOpen(false)} disabled={isCreating}>
                  Cancel
                </Button>
                <Button
                  onClick={handleCreateCase}
                  disabled={isCreating || !createForm.customerId || !createForm.originalAmount || !createForm.overdueAmount}
                >
                  {isCreating ? "Creating…" : "Create case"}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </DashboardLayout>
  );
}

function Detail({ label, value, tone = "text-ink" }: { label: string; value: string; tone?: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("mt-0.5 text-[15px] tabular-nums", tone)}>{value}</dd>
    </div>
  );
}

// The selected case, from live data: docs/design/screens/Cases.html.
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
  const recovery = probabilityPercent(c.recoveryProbability);
  const sla = c.slaStatus?.toLowerCase().replace("_", "-") || "on-track";
  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="flex items-center justify-between gap-2">
          <CaseId>{c.caseNumber}</CaseId>
          <PriorityBadge priority={c.priority} score={c.priorityScore} />
        </div>
        <h2 className="mt-2.5 mb-0.5 font-serif text-2xl leading-tight font-normal">{c.customer?.name ?? "—"}</h2>
        <p className="text-[13px] text-muted-foreground">
          {c.dcaAgency?.agencyName ?? "Unassigned"} · {STATUS_META[c.status].label}
        </p>
      </div>

      <dl className="grid grid-cols-2 gap-x-3 gap-y-3.5 border-y border-divider py-3.5">
        <div>
          <dt className="text-xs text-muted-foreground">Outstanding</dt>
          <dd className="font-serif text-[22px] tabular-nums">{formatMoney(outstandingOf(c))}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Chance of recovery</dt>
          <dd className={cn("font-serif text-[22px] tabular-nums", probabilityTone(recovery))}>{formatProbability(c.recoveryProbability)}</dd>
        </div>
        <Detail label="Overdue" value={formatMoney(c.overdueAmount)} />
        <Detail label="Paid" value={formatMoney(c.paidAmount)} tone={Number(c.paidAmount ?? 0) > 0 ? "text-success" : "text-ink"} />
        <Detail label="Days overdue" value={String(c.agingDays)} />
        <div>
          <dt className="text-xs text-muted-foreground">SLA</dt>
          <dd className="mt-0.5">
            <SlaStatus status={sla} />
          </dd>
        </div>
        <Detail label="Contact attempts" value={String(c.contactAttempts)} />
      </dl>

      <div>
        <p className="text-sm leading-normal whitespace-pre-wrap text-[#3C4A43]">{c.notes || "No notes on this case."}</p>
        <p className="mt-1.5 text-xs text-muted-foreground">Updated {getRelativeTime(new Date(c.updatedAt))}</p>
      </div>

      {(c.customer?.phone || c.customer?.email) && (
        <div className="flex flex-wrap gap-2">
          {c.customer?.phone && (
            <Button asChild variant="outline" size="sm">
              <a href={`tel:${c.customer.phone}`}>
                <Phone aria-hidden="true" /> Call
              </a>
            </Button>
          )}
          {c.customer?.email && (
            <Button asChild variant="outline" size="sm">
              <a href={`mailto:${c.customer.email}?subject=Regarding Case ${c.caseNumber}`}>
                <Mail aria-hidden="true" /> Email
              </a>
            </Button>
          )}
        </div>
      )}

      <StatusActionButtons c={c} onChanged={onChanged} />
      <AssignAgentControl c={c} onChanged={onChanged} />

      <div className="flex gap-2.5">
        <Button asChild className="flex-1">
          <Link href={`/cases/${c.id}`} className="text-primary-foreground hover:text-primary-foreground">
            Open case
          </Link>
        </Button>
        {showAllocate && (
          <Button variant="outline" className="flex-1" onClick={onAllocate}>
            {c.dcaAgencyId ? "Re-allocate" : "Allocate"}
          </Button>
        )}
      </div>
    </div>
  );
}

// Below 640px the case table becomes stacked cards; a tap opens the case.
function CaseCards({
  loading,
  cases,
  emptyText,
  selectable,
  checkedIds,
  onToggle,
}: {
  loading: boolean;
  cases: CaseItem[];
  emptyText: string;
  selectable: boolean;
  checkedIds: Set<string>;
  onToggle: (id: string) => void;
}) {
  if (loading) return <LoadingState rows={4} rowClassName="h-[104px]" className="p-3 sm:hidden" label="Loading cases" />;
  if (cases.length === 0)
    return (
      <div className="p-4 sm:hidden">
        <EmptyState>{emptyText}</EmptyState>
      </div>
    );
  return (
    <ul className="divide-y divide-divider sm:hidden" aria-label="Open cases">
      {cases.map((c) => (
        <li key={c.raw.id} className="flex items-start gap-3 px-4 py-3.5">
          {selectable && (
            <Checkbox
              className="mt-1"
              checked={checkedIds.has(c.raw.id)}
              onCheckedChange={() => onToggle(c.raw.id)}
              aria-label={`Select ${c.id}`}
            />
          )}
          <Link href={`/cases/${c.raw.id}`} className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <CaseId>{c.id}</CaseId>
              <PriorityBadge priority={c.priority} score={c.priorityScore} />
            </div>
            <p className="mt-1 truncate text-sm font-medium text-ink">{c.customer}</p>
            <p className="truncate text-xs text-muted-foreground">{c.dca}</p>
            <div className="mt-2 flex items-center justify-between gap-3 text-[13px]">
              <span className="tabular-nums">
                {formatInr(c.overdueAmount)} <span className="text-muted-foreground">· {c.agingDays} d</span>
              </span>
              <ProbabilityMeter value={c.raw.recoveryProbability} />
            </div>
            {c.raw.reviewFlaggedAt && <Tag tone="warning" className="mt-2">Review</Tag>}
          </Link>
        </li>
      ))}
    </ul>
  );
}
