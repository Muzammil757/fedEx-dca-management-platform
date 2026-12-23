"use client";

// Loading, empty and error states for every list and chart (docs/design/DESIGN.md).
import { AlertCircle, RotateCw } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// Skeleton blocks on the divider colour.
export function LoadingState({
  rows = 3,
  rowClassName = "h-12",
  className,
  label = "Loading",
}: {
  rows?: number;
  rowClassName?: string;
  className?: string;
  label?: string;
}) {
  return (
    <div className={cn("space-y-2.5", className)} aria-busy="true" aria-live="polite">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={cn("animate-pulse rounded-md bg-divider", rowClassName)} />
      ))}
    </div>
  );
}

// A chart-shaped skeleton.
export function ChartSkeleton({ height = 220, className }: { height?: number; className?: string }) {
  return (
    <div
      className={cn("animate-pulse rounded-md bg-divider", className)}
      style={{ height }}
      aria-busy="true"
    >
      <span className="sr-only">Loading chart</span>
    </div>
  );
}

// Short sentence and an optional action.
export function EmptyState({
  children,
  action,
  className,
}: {
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-3 rounded-md border border-dashed border-control-border px-4 py-10 text-center",
        className
      )}
    >
      <p className="max-w-sm text-sm text-muted-foreground">{children}</p>
      {action}
    </div>
  );
}

// Brick alert with Retry.
export function ErrorState({
  message,
  onRetry,
  className,
}: {
  message: string;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-wrap items-center gap-3 rounded-[10px] border border-danger-border bg-alert-bg px-4 py-3 text-sm text-alert-fg",
        className
      )}
    >
      <AlertCircle className="size-[18px] shrink-0 text-danger" aria-hidden="true" />
      <span className="min-w-0 flex-1">{message}</span>
      {onRetry && (
        <Button size="sm" variant="destructive" onClick={onRetry}>
          <RotateCw aria-hidden="true" /> Retry
        </Button>
      )}
    </div>
  );
}

// Picks one of the three states, or renders the content.
export function DataState({
  loading,
  error,
  empty,
  emptyText,
  emptyAction,
  onRetry,
  loadingFallback,
  children,
}: {
  loading: boolean;
  error: string | null | undefined;
  empty: boolean;
  emptyText: ReactNode;
  emptyAction?: ReactNode;
  onRetry?: () => void;
  loadingFallback?: ReactNode;
  children: ReactNode;
}) {
  if (loading) return <>{loadingFallback ?? <LoadingState />}</>;
  if (error) return <ErrorState message={error} onRetry={onRetry} />;
  if (empty) return <EmptyState action={emptyAction}>{emptyText}</EmptyState>;
  return <>{children}</>;
}
