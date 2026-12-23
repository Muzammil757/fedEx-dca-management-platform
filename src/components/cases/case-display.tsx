"use client";

// Labels, colours and formatting shared by the cases pages.
import { AlertCircle } from "lucide-react";
import type { ReactNode } from "react";
import { DataState, LoadingState } from "@/components/shared/states";
import { WorkflowTag } from "@/components/shared/status";
import type { CaseStatus } from "@/lib/workflow/case-workflow";
import { formatInrExact } from "@/lib/format";

// Workflow status labels; every status shows as an outlined tag (DESIGN.md).
const TAG = "border-control-border text-ink";
export const STATUS_META: Record<CaseStatus, { label: string; className: string }> = {
  unassigned: { label: "Unassigned", className: TAG },
  allocated: { label: "Allocated", className: TAG },
  contacted: { label: "Contacted", className: TAG },
  negotiating: { label: "Negotiating", className: TAG },
  payment_plan: { label: "Payment plan", className: TAG },
  escalated: { label: "Escalated", className: TAG },
  legal_review: { label: "Legal review", className: TAG },
  resolved: { label: "Resolved", className: TAG },
  closed: { label: "Closed", className: TAG },
  written_off: { label: "Written off", className: TAG },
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
  return <WorkflowTag>{STATUS_META[status].label}</WorkflowTag>;
}

// Priority in the status-pair colours.
export const PRIORITY_STYLES: Record<string, string> = {
  critical: "bg-danger-bg text-danger-fg border-transparent",
  high: "bg-warning-bg text-warning-fg border-transparent",
  medium: "bg-success-bg text-success-fg border-transparent",
  low: "bg-neutral-bg text-neutral-fg border-transparent",
};

export function formatMoney(value: string | number | null | undefined): string {
  return formatInrExact(Number(value ?? 0));
}

// Outstanding = overdue - paid, never below zero (exact in cents).
export function outstandingOf(c: { overdueAmount: string; paidAmount: string | null }): number {
  const cents = Math.round(Number(c.overdueAmount) * 100) - Math.round(Number(c.paidAmount ?? 0) * 100);
  return Math.max(cents, 0) / 100;
}

export function formatDateTime(value: string | Date | null | undefined): string {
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
  return (
    <DataState
      loading={loading}
      error={error}
      empty={empty}
      emptyText={emptyText}
      onRetry={onRetry}
      loadingFallback={<LoadingState rows={rows} rowClassName="h-14" />}
    >
      {children}
    </DataState>
  );
}

// A server error under a form.
export function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="flex items-start gap-2.5 rounded-md bg-danger-bg px-3.5 py-2.5 text-sm leading-[1.45] text-danger-fg"
    >
      <AlertCircle className="mt-px size-4 shrink-0 text-danger" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}
