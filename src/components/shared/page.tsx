// Page and section building blocks of the "Private Bank" system (docs/design/DESIGN.md).
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

// Date line, serif title, optional description and actions on the right.
export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  className,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-end justify-between gap-4", className)}>
      <div className="min-w-0 max-sm:w-full sm:flex-[1_1_18rem]">
        {eyebrow && <p className="eyebrow mb-1 text-[13px] tracking-[0.08em]">{eyebrow}</p>}
        <h1 className="font-serif text-[28px] leading-tight font-normal text-ink sm:text-[34px]">{title}</h1>
        {description && <p className="mt-1 text-[15px] text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex min-w-0 flex-wrap items-center gap-2.5 max-sm:w-full">{actions}</div>}
    </div>
  );
}

// Today in the header style: "WEDNESDAY, 23 DECEMBER".
export function todayEyebrow(date = new Date()): string {
  return date
    .toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })
    .toUpperCase();
}

// Panel card with an optional serif title row.
export function Panel({
  title,
  description,
  action,
  children,
  className,
  bodyClassName,
  divided = false,
}: {
  title?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  // Draw a divider under the title (for tables that start at the edge).
  divided?: boolean;
}) {
  return (
    <section className={cn("min-w-0 rounded-lg border border-border bg-panel", className)}>
      {(title || action) && (
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-2 px-4 pt-4 sm:px-5",
            divided ? "border-b border-divider pb-3.5" : "pb-2"
          )}
        >
          <div className="min-w-0">
            {title && <h2 className="font-serif text-xl leading-tight font-normal text-ink">{title}</h2>}
            {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
          </div>
          {action}
        </div>
      )}
      <div className={cn(divided ? "" : "px-4 pb-4 sm:px-5 sm:pb-5", bodyClassName)}>{children}</div>
    </section>
  );
}

// KPI tile: muted label, serif figure, one-line note.
export function KpiTile({
  label,
  value,
  note,
  tone = "muted",
}: {
  label: ReactNode;
  value: ReactNode;
  note?: ReactNode;
  // "positive" only for a real positive change.
  tone?: "muted" | "positive" | "negative";
}) {
  return (
    <div className="min-w-0 rounded-lg border border-border bg-panel px-3.5 py-3 sm:px-5 sm:py-[18px]">
      <div className="text-[13px] text-muted-foreground max-sm:text-xs">{label}</div>
      <div className="mt-1 mb-0.5 font-serif text-[22px] leading-tight tabular-nums break-words sm:mt-1.5 sm:mb-1 sm:text-[34px]">{value}</div>
      {note && (
        <div
          className={cn(
            "text-[13px] max-sm:text-xs",
            tone === "positive" && "text-success",
            tone === "negative" && "text-danger-fg",
            tone === "muted" && "text-muted-foreground"
          )}
        >
          {note}
        </div>
      )}
    </div>
  );
}

// One card split into cells with dividers.
export function MetricStrip({ items }: { items: { label: ReactNode; value: ReactNode }[] }) {
  return (
    <div className="grid grid-cols-2 overflow-hidden rounded-lg border border-border bg-panel sm:flex sm:flex-wrap">
      {items.map((item, i) => (
        <div
          key={i}
          className="-mr-px -mb-px min-w-0 border-r border-b border-divider px-3.5 py-3 sm:flex-[1_1_160px] sm:px-5 sm:py-3.5"
        >
          <div className="font-serif text-lg leading-tight tabular-nums sm:text-[22px]">{item.value}</div>
          <div className="mt-0.5 text-xs text-muted-foreground sm:truncate" title={typeof item.label === "string" ? item.label : undefined}>
            {item.label}
          </div>
        </div>
      ))}
    </div>
  );
}

// Case number in monospace.
export function CaseId({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("font-mono text-[13px] whitespace-nowrap text-id", className)}>{children}</span>;
}
