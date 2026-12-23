"use client";

// Audit log viewer (admin only): every audit row of the enterprise, newest
// first, with filters, paging and a CSV export of the filtered rows.
import { Fragment, useCallback, useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Download, ScrollText } from "lucide-react";
import { toast } from "sonner";
import { DashboardLayout } from "@/components/DashboardLayout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { governanceApi, type AuditFilters, type AuditRow } from "@/lib/data/governance-api";

const PAGE_SIZE = 50;
const ANY = "any";

const ACTIONS = [
  "create", "update", "delete", "assign", "unassign", "assign_agent", "status_change", "escalate", "resolve",
  "write_off", "close", "reopen", "contact", "payment", "import", "batch_allocate", "allocation_skipped",
  "recompute", "pause", "resume", "sla_extend", "sla_run", "rule_action", "flag_review", "flag_agency",
  "login", "logout", "export",
];
const ENTITY_TYPES = [
  "case", "customer", "dca_agency", "user", "payment", "note", "contact_attempt", "import_batch",
  "allocation_batch", "engine", "sla_policy", "sla_alert", "automation_rule", "activity_log",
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
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const result = await governanceApi.auditLogs({ ...filters, limit: PAGE_SIZE, offset });
    setLoading(false);
    if (!result.ok) {
      toast.error("The audit log could not be loaded", { description: result.error });
      return;
    }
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
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-bold text-foreground">
              <ScrollText className="h-6 w-6 text-primary" />
              Audit Log
            </h1>
            <p className="text-sm text-muted-foreground">Every recorded change, sign-in and export, newest first.</p>
          </div>
          <Button variant="outline" className="gap-2" onClick={exportCsv} disabled={exporting || total === 0}>
            <Download className="h-4 w-4" /> {exporting ? "Exporting…" : "Export CSV"}
          </Button>
        </div>

        <Card>
          <CardContent className="grid gap-4 p-5 md:grid-cols-6">
            <div className="space-y-1.5">
              <Label>Action</Label>
              <Select value={form.action} onValueChange={(v) => setForm({ ...form, action: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY}>Any action</SelectItem>
                  {ACTIONS.map((a) => <SelectItem key={a} value={a}>{label(a)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Record type</Label>
              <Select value={form.entityType} onValueChange={(v) => setForm({ ...form, entityType: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY}>Any type</SelectItem>
                  {ENTITY_TYPES.map((t) => <SelectItem key={t} value={t}>{label(t)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor="entity-id">Record id</Label>
              <Input id="entity-id" placeholder="e.g. a case id" value={form.entityId} onChange={(e) => setForm({ ...form, entityId: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="from">From</Label>
              <Input id="from" type="date" value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="to">To</Label>
              <Input id="to" type="date" value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} />
            </div>
            <div className="flex gap-2 md:col-span-6">
              <Button onClick={apply}>Apply filters</Button>
              <Button variant="ghost" onClick={reset}>Reset</Button>
              <span className="ml-auto self-center text-sm text-muted-foreground">{total} row(s)</span>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-8" />
                  <TableHead>When</TableHead>
                  <TableHead>Who</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>Record</TableHead>
                  <TableHead>Description</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <Fragment key={r.id}>
                    <TableRow className="cursor-pointer" onClick={() => setOpen(open === r.id ? null : r.id)}>
                      <TableCell>{open === r.id ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</TableCell>
                      <TableCell className="whitespace-nowrap text-xs">{new Date(r.createdAt).toLocaleString()}</TableCell>
                      <TableCell className="text-xs">
                        <div>{r.userEmail ?? "—"}</div>
                        <div className="text-muted-foreground">{r.userRole ? label(r.userRole) : ""}</div>
                      </TableCell>
                      <TableCell><Badge variant="outline">{label(r.action)}</Badge></TableCell>
                      <TableCell className="text-xs">
                        <div>{label(r.entityType)}</div>
                        <div className="text-muted-foreground">{r.entityName ?? ""}</div>
                      </TableCell>
                      <TableCell className="max-w-md text-sm">{r.description}</TableCell>
                    </TableRow>
                    {open === r.id && (
                      <TableRow>
                        <TableCell />
                        <TableCell colSpan={5} className="bg-secondary/40">
                          <div className="grid gap-4 text-xs md:grid-cols-2">
                            <div>
                              <p className="mb-1 font-medium">Before</p>
                              <pre className="whitespace-pre-wrap break-all">{r.oldValues ? JSON.stringify(r.oldValues, null, 2) : "—"}</pre>
                            </div>
                            <div>
                              <p className="mb-1 font-medium">After</p>
                              <pre className="whitespace-pre-wrap break-all">{r.newValues ? JSON.stringify(r.newValues, null, 2) : "—"}</pre>
                            </div>
                            {r.entityId && <p className="text-muted-foreground md:col-span-2">Record id: {r.entityId}</p>}
                          </div>
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                ))}
                {rows.length === 0 && !loading && (
                  <TableRow>
                    <TableCell colSpan={6} className="py-10 text-center text-sm text-muted-foreground">No audit rows match these filters.</TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <div className="flex items-center justify-end gap-2">
          <span className="text-sm text-muted-foreground">Page {page} of {pages}</span>
          <Button variant="outline" size="sm" disabled={offset === 0 || loading} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>Previous</Button>
          <Button variant="outline" size="sm" disabled={offset + PAGE_SIZE >= total || loading} onClick={() => setOffset(offset + PAGE_SIZE)}>Next</Button>
        </div>
      </div>
    </DashboardLayout>
  );
}
