"use client";

// Audit log viewer (admin only): every audit row of the enterprise, newest
// first, with filters, paging and a CSV export of the filtered rows.
import { Fragment, useCallback, useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Download } from "lucide-react";
import { toast } from "sonner";
import { DashboardLayout } from "@/components/DashboardLayout";
import { formatDateTime } from "@/components/cases/case-display";
import { DateField } from "@/components/shared/date-field";
import { PageHeader, Panel } from "@/components/shared/page";
import { WorkflowTag } from "@/components/shared/status";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { governanceApi, type AuditFilters, type AuditRow } from "@/lib/data/governance-api";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 50;
const ANY = "any";

const ACTIONS = [
  "create", "update", "delete", "assign", "unassign", "assign_agent", "status_change", "escalate", "resolve",
  "write_off", "close", "reopen", "contact", "payment", "import", "batch_allocate", "allocation_skipped",
  "recompute", "pause", "resume", "sla_extend", "sla_run", "rule_action", "flag_review", "flag_agency",
  "ingest", "revoke", "demo_reset", "login", "logout", "export",
];
const ENTITY_TYPES = [
  "case", "customer", "dca_agency", "user", "payment", "note", "contact_attempt", "import_batch",
  "allocation_batch", "engine", "sla_policy", "sla_alert", "automation_rule", "activity_log", "api_key",
  "demo_data",
];
const label = (s: string) => s.replace(/_/g, " ");

// Date inputs give YYYY-MM-DD; the end date covers the whole day (UTC).
function toQuery(form: { action: string; entityType: string; entityId: string; from: string; to: string }): AuditFilters {
  return {
    action: form.action === ANY ? undefined : form.action,
    entityType: form.entityType === ANY ? undefined : form.entityType,
    entityId: form.entityId.trim() || undefined,
    startDate: form.from ? `${form.from}T00:00:00.000Z` : undefined,
    endDate: form.to ? `${form.to}T23:59:59.999Z` : undefined,
  };
}

export default function AuditLogPage() {
  const [form, setForm] = useState({ action: ANY, entityType: ANY, entityId: "", from: "", to: "" });
  const [filters, setFilters] = useState<AuditFilters>({});
  const [offset, setOffset] = useState(0);
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const result = await governanceApi.auditLogs({ ...filters, limit: PAGE_SIZE, offset });
    setLoading(false);
    if (!result.ok) {
      setLoadError(result.error);
      return;
    }
    setLoadError(null);
    setRows(result.data.logs);
    setTotal(result.data.total);
  }, [filters, offset]);
  useEffect(() => {
    load();
  }, [load]);

  const apply = () => {
    setOffset(0);
    setFilters(toQuery(form));
  };
  const reset = () => {
    setForm({ action: ANY, entityType: ANY, entityId: "", from: "", to: "" });
    setOffset(0);
    setFilters({});
  };

  const exportCsv = async () => {
    setExporting(true);
    try {
      const response = await fetch(governanceApi.auditExportUrl(filters), { credentials: "include" });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        toast.error("Export failed", { description: body?.error ?? `Error ${response.status}` });
        return;
      }
      const blob = await response.blob();
      const name = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? "audit-log.csv";
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      link.click();
      URL.revokeObjectURL(url);
      toast.success("Audit log exported", { description: `${total} row(s); the export is itself recorded.` });
    } finally {
      setExporting(false);
    }
  };

  const page = Math.floor(offset / PAGE_SIZE) + 1;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <DashboardLayout requiredRole="enterprise_admin">
      <div className="flex flex-col gap-[22px]">
        <PageHeader
          eyebrow="Admin"
          title="Audit log"
          description="Every recorded change, sign-in and export, newest first."
          actions={
            <Button variant="outline" onClick={exportCsv} disabled={exporting || total === 0}>
              <Download aria-hidden="true" /> {exporting ? "Exporting…" : "Export CSV"}
            </Button>
          }
        />

        <Panel>
          <div className="grid gap-4 pt-5 sm:grid-cols-2 lg:grid-cols-6">
            <div className="space-y-1.5">
              <Label htmlFor="audit-action">Action</Label>
              <Select value={form.action} onValueChange={(v) => setForm({ ...form, action: v })}>
                <SelectTrigger id="audit-action" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY}>Any action</SelectItem>
                  {ACTIONS.map((a) => <SelectItem key={a} value={a}>{label(a)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="audit-type">Record type</Label>
              <Select value={form.entityType} onValueChange={(v) => setForm({ ...form, entityType: v })}>
                <SelectTrigger id="audit-type" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY}>Any type</SelectItem>
                  {ENTITY_TYPES.map((t) => <SelectItem key={t} value={t}>{label(t)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="entity-id">Record id</Label>
              <Input id="entity-id" placeholder="For example a case id" value={form.entityId} onChange={(e) => setForm({ ...form, entityId: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="from">From</Label>
              <DateField id="from" value={form.from} onChange={(v) => setForm({ ...form, from: v })} className="h-[42px] w-full" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="to">To</Label>
              <DateField id="to" value={form.to} onChange={(v) => setForm({ ...form, to: v })} className="h-[42px] w-full" />
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-6">
              <Button onClick={apply}>Apply filters</Button>
              <Button variant="ghost" onClick={reset}>Reset</Button>
              <span className="ml-auto text-sm text-muted-foreground tabular-nums">{total} row(s)</span>
            </div>
          </div>
        </Panel>

        <Panel title="Entries" divided>
          {loadError ? (
            <div className="p-5">
              <ErrorState message={`The audit log could not be loaded. ${loadError}`} onRetry={() => void load()} />
            </div>
          ) : loading && rows.length === 0 ? (
            <LoadingState rows={6} rowClassName="h-11" className="p-5" label="Loading audit log" />
          ) : rows.length === 0 ? (
            <div className="p-5">
              <EmptyState>No audit rows match these filters.</EmptyState>
            </div>
          ) : (
            <>
            <ul className={cn("divide-y divide-divider sm:hidden", loading && "opacity-60")} aria-label="Audit entries">
              {rows.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    className="w-full px-4 py-3 text-left"
                    aria-expanded={open === r.id}
                    onClick={() => setOpen(open === r.id ? null : r.id)}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <WorkflowTag>{label(r.action)}</WorkflowTag>
                      <span className="text-xs text-muted-foreground tabular-nums">{formatDateTime(r.createdAt)}</span>
                    </span>
                    <span className="mt-1.5 block truncate text-sm">{r.userEmail ?? "—"}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {label(r.entityType)}
                      {r.entityName ? ` · ${r.entityName}` : ""}
                    </span>
                    {r.description && <span className="mt-1 block text-[13px] text-ink">{r.description}</span>}
                  </button>
                  {open === r.id && (
                    <div className="mx-4 mb-3 grid gap-3 rounded-md bg-canvas p-3 text-xs">
                      <div className="min-w-0">
                        <p className="eyebrow mb-1">Before</p>
                        <pre className="font-mono break-all whitespace-pre-wrap">{r.oldValues ? JSON.stringify(r.oldValues, null, 2) : "—"}</pre>
                      </div>
                      <div className="min-w-0">
                        <p className="eyebrow mb-1">After</p>
                        <pre className="font-mono break-all whitespace-pre-wrap">{r.newValues ? JSON.stringify(r.newValues, null, 2) : "—"}</pre>
                      </div>
                      {r.entityId && <p className="break-all text-muted-foreground">Record id: <span className="font-mono">{r.entityId}</span></p>}
                    </div>
                  )}
                </li>
              ))}
            </ul>
            <Table className="min-w-[860px]" containerClassName="max-sm:hidden" aria-busy={loading}>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="w-12 pl-5"><span className="sr-only">Details</span></TableHead>
                  <TableHead>When</TableHead>
                  <TableHead>Who</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>Record</TableHead>
                  <TableHead className="pr-5">Description</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className={cn(loading && "opacity-60")}>
                {rows.map((r) => (
                  <Fragment key={r.id}>
                    <TableRow
                      className="cursor-pointer"
                      data-state={open === r.id ? "selected" : undefined}
                      onClick={() => setOpen(open === r.id ? null : r.id)}
                    >
                      <TableCell className="pl-5">
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-expanded={open === r.id}
                          aria-label={open === r.id ? "Hide details" : "Show details"}
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpen(open === r.id ? null : r.id);
                          }}
                        >
                          {open === r.id ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
                        </Button>
                      </TableCell>
                      <TableCell className="text-xs whitespace-nowrap tabular-nums">{formatDateTime(r.createdAt)}</TableCell>
                      <TableCell className="text-xs">
                        <div>{r.userEmail ?? "—"}</div>
                        <div className="text-muted-foreground">{r.userRole ? label(r.userRole) : ""}</div>
                      </TableCell>
                      <TableCell><WorkflowTag>{label(r.action)}</WorkflowTag></TableCell>
                      <TableCell className="text-xs">
                        <div>{label(r.entityType)}</div>
                        <div className="text-muted-foreground">{r.entityName ?? ""}</div>
                      </TableCell>
                      <TableCell className="w-full max-w-0 pr-5 text-sm">
                        <div className="truncate" title={r.description ?? undefined}>{r.description}</div>
                      </TableCell>
                    </TableRow>
                    {open === r.id && (
                      <TableRow className="hover:bg-transparent">
                        <TableCell />
                        <TableCell colSpan={5} className="pr-5 whitespace-normal" data-wrap>
                          <div className="grid gap-4 rounded-md bg-canvas p-4 text-xs md:grid-cols-2">
                            <p className="text-sm md:col-span-2">{r.description}</p>
                            <div className="min-w-0">
                              <p className="eyebrow mb-1">Before</p>
                              <pre className="font-mono break-all whitespace-pre-wrap">{r.oldValues ? JSON.stringify(r.oldValues, null, 2) : "—"}</pre>
                            </div>
                            <div className="min-w-0">
                              <p className="eyebrow mb-1">After</p>
                              <pre className="font-mono break-all whitespace-pre-wrap">{r.newValues ? JSON.stringify(r.newValues, null, 2) : "—"}</pre>
                            </div>
                            {r.entityId && <p className="text-muted-foreground md:col-span-2">Record id: <span className="font-mono">{r.entityId}</span></p>}
                          </div>
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                ))}
              </TableBody>
            </Table>
            </>
          )}

          {!loadError && rows.length > 0 && (
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-divider px-[18px] py-3 text-[13px] text-muted-foreground">
              <span className="mr-auto tabular-nums sm:mr-0">Page {page} of {pages}</span>
              <Button variant="outline" size="sm" disabled={offset === 0 || loading} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>Previous</Button>
              <Button variant="outline" size="sm" disabled={offset + PAGE_SIZE >= total || loading} onClick={() => setOffset(offset + PAGE_SIZE)}>Next</Button>
            </div>
          )}
        </Panel>
      </div>
    </DashboardLayout>
  );
}
