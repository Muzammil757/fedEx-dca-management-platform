"use client";

// CSV case import (admin): template download, upload, and the import report
// (rows imported, rows rejected with line number and reasons), plus the
// enterprise's recent imports.
import { useCallback, useEffect, useRef, useState } from "react";
import { Download, FileUp, Upload } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { caseApi, type ImportReport } from "@/lib/data/case-api";
import {
  IMPORT_MAX_BYTES,
  IMPORT_MAX_ROWS,
  IMPORT_REQUIRED_COLUMNS,
  IMPORT_TEMPLATE_COLUMNS,
} from "@/lib/import/columns";
import { FormError, ListState, formatDateTime } from "./case-display";

// Two example rows: a quoted name with a comma, and the minimum columns.
// In IMPORT_TEMPLATE_COLUMNS order.
const TEMPLATE_ROWS = [
  ['"Acme Traders, Pvt Ltd"', "accounts@acme.example", "+91 98000 00000", "Mumbai", "MH", "medium", "commercial", "150000", "125000.50", "2026-09-30", '"Asked for a call back, after 5pm"'],
  ["Ravi Kumar", "", "", "", "", "", "", "20000", "20000", "", ""],
];

function downloadTemplate() {
  const csv = [IMPORT_TEMPLATE_COLUMNS.join(","), ...TEMPLATE_ROWS.map((r) => r.join(","))].join("\r\n") + "\r\n";
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "case-import-template.csv";
  a.click();
  URL.revokeObjectURL(url);
}

export function ImportCasesDialog({
  open,
  onOpenChange,
  onImported,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported: () => void | Promise<void>;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<(ImportReport & { customersCreated: number }) | null>(null);
  const [history, setHistory] = useState<ImportReport[] | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    setHistoryError(null);
    const result = await caseApi.imports();
    if (result.ok) setHistory(result.data.batches);
    else setHistoryError(result.error);
  }, []);

  useEffect(() => {
    if (open) {
      setFile(null);
      setReport(null);
      setError(null);
      void loadHistory();
    }
  }, [open, loadHistory]);

  const choose = (chosen: File | null) => {
    setReport(null);
    setError(null);
    if (chosen && chosen.size > IMPORT_MAX_BYTES) {
      setFile(null);
      setError("The file is larger than 1 MB. Split it into smaller files.");
      return;
    }
    setFile(chosen);
  };

  const upload = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    const result = await caseApi.importCsv(file);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setReport({ ...result.data.batch, customersCreated: result.data.customersCreated });
    setFile(null);
    if (fileInput.current) fileInput.current.value = "";
    toast.success(`Imported ${result.data.batch.rowsOk} case(s)`, {
      description: result.data.batch.rowsFailed > 0 ? `${result.data.batch.rowsFailed} row(s) rejected; see the report` : undefined,
    });
    void loadHistory();
    await onImported();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileUp className="h-5 w-5 text-primary" />
            Import cases from CSV
          </DialogTitle>
          <DialogDescription>
            Up to {IMPORT_MAX_ROWS} rows and 1 MB per file. Required columns: {IMPORT_REQUIRED_COLUMNS.join(", ")}.
            Customers are matched by email (segment, consumer or commercial, applies to new customers); imported
            cases start unassigned and the engine sets their priority. Valid rows are imported and
            invalid rows are listed with the reason.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border p-3">
            <div className="flex-1 space-y-1 min-w-[220px]">
              <Label htmlFor="import-file">CSV file</Label>
              <Input
                id="import-file"
                ref={fileInput}
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => choose(e.target.files?.[0] ?? null)}
              />
            </div>
            <Button variant="outline" onClick={downloadTemplate} type="button">
              <Download className="mr-2 h-4 w-4" /> Template
            </Button>
            <Button onClick={upload} disabled={!file || busy}>
              <Upload className="mr-2 h-4 w-4" /> {busy ? "Importing..." : "Import"}
            </Button>
          </div>
          <FormError message={error} />

          {report && (
            <div className="space-y-3 rounded-lg border border-border bg-slate-50 p-3">
              <div className="flex flex-wrap gap-2">
                <Badge className="bg-emerald-100 text-emerald-700 border-emerald-200" variant="outline">
                  {report.rowsOk} imported
                </Badge>
                <Badge className={report.rowsFailed > 0 ? "bg-rose-100 text-rose-700 border-rose-200" : ""} variant="outline">
                  {report.rowsFailed} rejected
                </Badge>
                <Badge variant="outline">{report.customersCreated} new customer(s)</Badge>
              </div>
              {report.errors.length > 0 && (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-16 text-[10px] uppercase">Line</TableHead>
                      <TableHead className="text-[10px] uppercase">Why it was rejected</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {report.errors.map((e) => (
                      <TableRow key={e.line}>
                        <TableCell className="font-mono text-xs">{e.line}</TableCell>
                        <TableCell className="text-xs">{e.errors.join("; ")}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>
          )}

          <div className="space-y-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Recent imports</p>
            <ListState
              loading={history === null && !historyError}
              error={historyError}
              empty={(history ?? []).length === 0}
              emptyText="No imports yet."
              onRetry={loadHistory}
              rows={2}
            >
              <ul className="divide-y divide-border text-xs">
                {(history ?? []).slice(0, 5).map((b) => (
                  <li key={b.id} className="flex items-center justify-between gap-3 py-2">
                    <span className="truncate font-semibold">{b.fileName ?? "upload.csv"}</span>
                    <span className="shrink-0 text-muted-foreground">
                      {b.rowsOk} in · {b.rowsFailed} rejected · {formatDateTime(b.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            </ListState>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
