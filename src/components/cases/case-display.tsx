"use client";

// Labels, colours and formatting shared by the cases pages.
import { AlertCircle, Inbox, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { CaseStatus } from "@/lib/workflow/case-workflow";

export const STATUS_META: Record<CaseStatus, { label: string; className: string }> = {
  unassigned: { label: "Unassigned", className: "bg-slate-100 text-slate-700 border-slate-200" },
  allocated: { label: "Allocated", className: "bg-blue-100 text-blue-700 border-blue-200" },
  contacted: { label: "Contacted", className: "bg-sky-100 text-sky-700 border-sky-200" },
  negotiating: { label: "Negotiating", className: "bg-amber-100 text-amber-700 border-amber-200" },
  payment_plan: { label: "Payment Plan", className: "bg-emerald-100 text-emerald-700 border-emerald-200" },
  escalated: { label: "Escalated", className: "bg-orange-100 text-orange-700 border-orange-200" },
  legal_review: { label: "Legal Review", className: "bg-rose-100 text-rose-700 border-rose-200" },
  resolved: { label: "Resolved", className: "bg-green-100 text-green-700 border-green-200" },
  closed: { label: "Closed", className: "bg-zinc-200 text-zinc-700 border-zinc-300" },
  written_off: { label: "Written Off", className: "bg-stone-200 text-stone-700 border-stone-300" },
};

// What the action button says for a move to each status.
export const TRANSITION_LABELS: Record<CaseStatus, string> = {
  unassigned: "Reopen (unassigned)",
  allocated: "Reopen",
  contacted: "Mark contacted",
  negotiating: "Start negotiation",
  payment_plan: "Agree payment plan",
  escalated: "Escalate",
  legal_review: "Send to legal review",
  resolved: "Resolve (settlement)",
  closed: "Close & archive",
  written_off: "Write off",
};

export function StatusBadge({ status }: { status: CaseStatus }) {
  const meta = STATUS_META[status];
  return (
    <Badge variant="outline" className={`text-[10px] font-bold uppercase tracking-wider ${meta.className}`}>
      {meta.label}
    </Badge>
  );
}

export const PRIORITY_STYLES: Record<string, string> = {
  critical: "bg-rose-50 text-rose-600 border-rose-100",
  high: "bg-amber-50 text-amber-600 border-amber-100",
  medium: "bg-sky-50 text-sky-600 border-sky-100",
  low: "bg-emerald-50 text-emerald-600 border-emerald-100",
};

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });

export function formatMoney(value: string | number | null | undefined): string {
  return inr.format(Number(value ?? 0));
}

// Outstanding = overdue - paid, never below zero (exact in cents).
export function outstandingOf(c: { overdueAmount: string; paidAmount: string | null }): number {
  const cents = Math.round(Number(c.overdueAmount) * 100) - Math.round(Number(c.paidAmount ?? 0) * 100);
  return Math.max(cents, 0) / 100;
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  return new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  return new Date(value).toLocaleDateString("en-IN", { dateStyle: "medium" });
}

export const humanize = (value: string) => value.replace(/_/g, " ");

// Loading, error and empty states for a list, so every list shows one.
export function ListState({
  loading,
  error,
  empty,
  emptyText,
  onRetry,
  rows = 3,
  children,
}: {
  loading: boolean;
  error: string | null;
  empty: boolean;
  emptyText: string;
  onRetry?: () => void;
  rows?: number;
  children: ReactNode;
}) {
  if (loading) {
    return (
      <div className="space-y-3" aria-busy="true">
        {Array.from({ length: rows }, (_, i) => (
          <Skeleton key={i} className="h-14 w-full" />
        ))}
      </div>
    );
  }
  if (error) {
    return (
      <Alert variant="destructive">
        <AlertCircle className="h-4 w-4" />
        <AlertDescription className="flex items-center justify-between gap-3">
          <span>{error}</span>
          {onRetry && (
            <Button size="sm" variant="outline" onClick={onRetry}>
              <RefreshCw className="mr-1 h-3 w-3" /> Retry
            </Button>
          )}
        </AlertDescription>
      </Alert>
    );
  }
  if (empty) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border py-10 text-center">
        <Inbox className="h-6 w-6 text-muted-foreground" />
        <p className="text-sm text-muted-foreground">{emptyText}</p>
      </div>
    );
  }
  return <>{children}</>;
}

// A server error under a form.
export function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <Alert variant="destructive" className="py-2">
      <AlertCircle className="h-4 w-4" />
      <AlertDescription className="text-xs">{message}</AlertDescription>
    </Alert>
  );
}
