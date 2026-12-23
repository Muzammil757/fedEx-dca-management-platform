// Status pills, tags and bars in the DESIGN.md status-pair colours.
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export type Tone = "danger" | "warning" | "success" | "neutral" | "recommend";

export const TONE_PILL: Record<Tone, string> = {
  danger: "bg-danger-bg text-danger-fg",
  warning: "bg-warning-bg text-warning-fg",
  success: "bg-success-bg text-success-fg",
  neutral: "bg-neutral-bg text-neutral-fg",
  recommend: "bg-rec-bg text-rec-fg border border-rec-border",
};

export const TONE_DOT: Record<Tone, string> = {
  danger: "bg-danger",
  warning: "bg-warning",
  success: "bg-success",
  neutral: "bg-neutral",
  recommend: "bg-gold",
};

// Rounded pill (999px) in a status pair.
export function Pill({ tone, children, className }: { tone: Tone; children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2.5 py-[3px] text-xs font-medium whitespace-nowrap",
        TONE_PILL[tone],
        className
      )}
    >
      {children}
    </span>
  );
}

// Square-ish status tag (6px) in a status pair.
export function Tag({ tone, children, className }: { tone: Tone; children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-sm px-2 py-0.5 text-xs font-medium whitespace-nowrap",
        TONE_PILL[tone],
        className
      )}
    >
      {children}
    </span>
  );
}

const PRIORITY_TONE: Record<string, Tone> = {
  critical: "danger",
  high: "warning",
  medium: "success",
  low: "neutral",
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// "Critical 93": priority label and engine score.
export function PriorityPill({
  priority,
  score,
  className,
}: {
  priority: string | null | undefined;
  score?: number | null;
  className?: string;
}) {
  if (!priority) return <span className="text-muted-foreground">—</span>;
  return (
    <Pill tone={PRIORITY_TONE[priority] ?? "neutral"} className={className}>
      {cap(priority)}
      {score != null && <span className="ml-1 tabular-nums">{Math.round(score)}</span>}
    </Pill>
  );
}

// Coloured dot + text.
export function StatusDot({ tone, children, className }: { tone: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-[13px] whitespace-nowrap", className)}>
      <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", TONE_DOT[tone])} />
      {children}
    </span>
  );
}

const SLA_META: Record<string, { tone: Tone; label: string }> = {
  "not-started": { tone: "neutral", label: "Not started" },
  "on-track": { tone: "success", label: "On track" },
  on_track: { tone: "success", label: "On track" },
  "at-risk": { tone: "warning", label: "At risk" },
  at_risk: { tone: "warning", label: "At risk" },
  breached: { tone: "danger", label: "Breached" },
  met: { tone: "success", label: "Met" },
  missed: { tone: "danger", label: "Missed" },
};

export function slaTone(status: string | null | undefined): Tone {
  return (status && SLA_META[status]?.tone) || "neutral";
}

export function SlaStatus({ status, children }: { status: string | null | undefined; children?: ReactNode }) {
  if (!status) return <span className="text-muted-foreground">—</span>;
  const meta = SLA_META[status] ?? { tone: "neutral" as Tone, label: status.replace(/[_-]/g, " ") };
  return <StatusDot tone={meta.tone}>{children ?? meta.label}</StatusDot>;
}

// Workflow status: outlined tag.
export function WorkflowTag({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-sm border border-control-border px-2 py-0.5 text-xs font-medium whitespace-nowrap text-ink",
        className
      )}
    >
      {children}
    </span>
  );
}

// Recovery colour: green ≥ 70%, gold 45–69%, brick below.
export function recoveryColor(percent: number): string {
  if (percent >= 70) return "bg-success";
  if (percent >= 45) return "bg-gold";
  return "bg-danger";
}

// Thin progress bar on the divider track.
export function Bar({
  percent,
  colorClass,
  className,
  height = 6,
  label,
}: {
  percent: number;
  colorClass?: string;
  className?: string;
  height?: 5 | 6;
  label?: string;
}) {
  const width = Math.max(0, Math.min(100, percent));
  return (
    <div
      className={cn("w-full rounded-full bg-divider", className)}
      style={{ height }}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <div
        className={cn("rounded-full", colorClass ?? recoveryColor(percent))}
        style={{ height, width: `${width}%` }}
      />
    </div>
  );
}

// Recovery probability as a bar with the percentage.
export function RecoveryBar({ percent, className }: { percent: number | null | undefined; className?: string }) {
  if (percent == null) return <span className="text-muted-foreground">—</span>;
  return (
    <span className={cn("inline-flex min-w-[110px] items-center gap-2", className)}>
      <Bar percent={percent} height={5} className="flex-1" />
      <span className="text-[13px] tabular-nums">{percent.toFixed(1)}%</span>
    </span>
  );
}
