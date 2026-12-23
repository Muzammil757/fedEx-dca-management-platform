"use client";

// The engine on the case pages (docs/PLAN.md section 5):
// - ProbabilityCard: the recovery probability and priority, explained in
//   plain language (anyone who can see the case);
// - WhyThisDcaPanel: the allocation decisions with each agency's scores
//   (admin only; the endpoint returns 403 to DCA users);
// - AllocationDialog: auto-allocate, override with a reason, or unassign,
//   with a live preview of the score table (admin only);
// - BatchResultsDialog: what a batch auto-allocation did.
// Layout: docs/design/screens/CaseDetail.html and AllocateDialog.html.
import { useCallback, useEffect, useState } from "react";
import { formatPercent, formatShare, round1 } from "@/lib/format";
import { AlertTriangle, Star } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Panel, CaseId } from "@/components/shared/page";
import { Bar, Pill, PriorityPill } from "@/components/shared/status";
import { EmptyState, LoadingState } from "@/components/shared/states";
import { cn } from "@/lib/utils";
import {
  caseApi,
  type AgencyScore,
  type AllocationDecision,
  type AllocationPreview,
  type BatchReport,
  type CaseScore,
} from "@/lib/data/case-api";
import type { Case } from "@/lib/data/types";
import {
  FormError,
  ListState,
  formatDateTime,
  formatMoney,
  humanize,
  outstandingOf,
} from "./case-display";

// ============================================
// Small shared pieces
// ============================================

// "62%" from a stored probability ("0.6200") or a number in [0, 1].
export function formatProbability(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  return formatShare(Number(value));
}

// The probability as 0–100, or null when the case has not been scored.
export function probabilityPercent(value: string | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  return round1(Number(value) * 100);
}

// Recovery colours (DESIGN.md): green ≥ 70%, gold 45–69%, brick below.
export function probabilityTone(percent: number | null): string {
  if (percent === null) return "text-muted-foreground";
  if (percent >= 70) return "text-success";
  if (percent >= 45) return "text-gold-text";
  return "text-danger-fg";
}

// A compact probability: thin bar with the number (tables).
export function ProbabilityMeter({ value }: { value: string | null }) {
  const percent = probabilityPercent(value);
  if (percent === null) {
    return (
      <span className="text-muted-foreground" title="Not scored yet">
        —
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap" title={`${formatPercent(percent)} chance of recovery`}>
      <Bar percent={percent} height={5} className="w-10" />
      <span className="tabular-nums">{formatPercent(percent)}</span>
    </span>
  );
}

// The engine's priority label, with the 0–100 score next to it.
export function PriorityBadge({
  priority,
  score,
  className = "",
}: {
  priority: Case["priority"];
  score: number | null;
  className?: string;
}) {
  return (
    <span title={score === null ? "Not ranked yet" : `Priority score ${score} of 100`}>
      <PriorityPill priority={priority} score={score} className={className} />
    </span>
  );
}

const pct = (value: number) => formatShare(value);

function PointsChip({ points }: { points: number }) {
  const whole = Math.round(points);
  if (whole === 0) return <Pill tone="neutral">0 pts</Pill>;
  const up = whole > 0;
  return (
    <Pill tone={up ? "success" : "danger"}>
      {up ? "+" : "−"}
      {Math.abs(whole)} pts
    </Pill>
  );
}

// What each adjustment means, in one line.
const FACTOR_HINTS: Record<string, string> = {
  credit: "Scores above 650 raise the chance, scores below lower it.",
  promises: "Promises to pay logged in the last 30 days.",
  failed_streak: "Unanswered or wrong-number attempts since the last real contact.",
};

// ============================================
// Probability card (case detail)
// ============================================
export function ProbabilityCard({ caseId, version }: { caseId: string; version: number }) {
  const [score, setScore] = useState<CaseScore | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const result = await caseApi.score(caseId);
    if (result.ok) setScore(result.data.score);
    else setError(result.error);
  }, [caseId]);

  useEffect(() => {
    void load();
  }, [load, version]);

  return (
    <Panel title="Recovery outlook" bodyClassName="pt-2">
      <ListState loading={!score && !error} error={error} empty={false} emptyText="" onRetry={load} rows={3}>
        {score && <ProbabilityBody score={score} />}
      </ListState>
    </Panel>
  );
}

function ProbabilityBody({ score }: { score: CaseScore }) {
  const explanation = score.probability;

  if (!score.open || !explanation) {
    const stored = probabilityPercent(score.recoveryProbability);
    return (
      <p className="text-sm text-muted-foreground">
        This case is {humanize(score.status)}, so the engine no longer scores it.
        {stored !== null && <> Its last recovery probability was <span className="font-medium text-ink">{formatPercent(stored)}</span>.</>}
      </p>
    );
  }

  const percent = round1(explanation.probability * 100);
  const base = explanation.base;
  const factors = score.priorityFactors;

  return (
    <div className="flex flex-col gap-5">
      {/* Probability */}
      <div>
        <div className="flex flex-wrap items-baseline gap-2.5">
          <span className={cn("font-serif text-[44px] leading-none tabular-nums", probabilityTone(percent))}>
            {formatPercent(percent)}
          </span>
          <span className="text-[13px] text-muted-foreground">chance at least 80% of the overdue amount is paid</span>
        </div>
        <Bar percent={percent} className="mt-2.5" label={`${formatPercent(percent)} chance of recovery`} />

        <ol className="mt-4">
          <li className="flex justify-between gap-3 border-t border-divider py-2.5">
            <div className="min-w-0">
              <p className="text-sm">Starting point: similar past cases</p>
              <p className="text-xs text-muted-foreground">
                {base.segment.label}.{" "}
                {base.cases === 0
                  ? `No finished case like this yet, so the engine uses the overall rate of ${pct(base.globalRate)}.`
                  : `${base.recovered} of ${base.cases} such cases recovered, blended with the overall rate of ${pct(base.globalRate)}.`}
              </p>
            </div>
            <span className="self-center">
              <Pill tone="neutral" className="tabular-nums">{pct(base.probability)}</Pill>
            </span>
          </li>
          {explanation.adjustments.map((a) => (
            <li key={a.factor} className="flex justify-between gap-3 border-t border-divider py-2.5">
              <div className="min-w-0">
                <p className="text-sm">{a.text.replace(/ → .*$/, "")}</p>
                <p className="text-xs text-muted-foreground">
                  {FACTOR_HINTS[a.factor]}{" "}
                  <span className="font-mono">(log-odds {a.logOdds >= 0 ? "+" : "−"}{Math.abs(a.logOdds).toFixed(2)})</span>
                </p>
              </div>
              <span className="self-center">
                <PointsChip points={a.points} />
              </span>
            </li>
          ))}
        </ol>
        {explanation.clamped && <p className="text-xs text-muted-foreground">The result is kept between 1% and 99%.</p>}
      </div>

      {/* Priority */}
      <div className="border-t border-divider pt-4">
        <p className="eyebrow">Priority</p>
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <PriorityPill priority={score.priority} score={score.priorityScore} />
          <span className="text-sm text-muted-foreground">
            {score.priorityScore === null ? "Not ranked yet" : <>Score <span className="text-ink tabular-nums">{score.priorityScore}</span> of 100</>}
          </span>
        </div>
        <p className="mt-1.5 text-xs text-muted-foreground">
          {score.priorityScore === null
            ? "The rank is set right after the next change to the enterprise's cases."
            : `Ranks above about ${score.priorityScore}% of the enterprise's open cases. 90+ is critical, 70+ high, 30+ medium.`}
        </p>
        {factors && (
          <div className="mt-3 rounded-[10px] bg-canvas p-3.5">
            <p className="text-sm">What sets the rank</p>
            <p className="text-xs text-muted-foreground">Expected recovery × amount still owed × urgency.</p>
            <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 text-[13px]">
              <dt className="text-muted-foreground">Chance of recovery</dt>
              <dd className="text-right tabular-nums">{pct(factors.probability)}</dd>
              <dt className="text-muted-foreground">Amount still owed</dt>
              <dd className="text-right tabular-nums">{formatMoney(factors.outstandingAmount)}</dd>
              <dt className="text-muted-foreground">Days overdue</dt>
              <dd className="text-right tabular-nums">{factors.ageingDays}</dd>
              <dt className="text-muted-foreground">SLA</dt>
              <dd className="text-right">
                {factors.slaAtRisk ? (
                  <span className="text-warning-fg">{humanize(factors.slaStatus ?? "at_risk")} (×1.5)</span>
                ) : (
                  "On track"
                )}
              </dd>
              <dt className="text-muted-foreground">Urgency</dt>
              <dd className="text-right tabular-nums">×{factors.urgency.toFixed(2)}</dd>
            </dl>
            <p className="mt-2 text-xs text-muted-foreground">Urgency grows with age, up to ×2 at 90 days.</p>
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================
// Score table (Why this DCA? and the allocation dialog)
// ============================================
const INELIGIBLE_LABELS: Record<string, string> = {
  not_active: "Not active",
  at_capacity: "At case cap",
};

function rowTag(s: AgencyScore, recommendedId?: string | null, chosenId?: string | null): { text: string; className: string } {
  const parts: string[] = [];
  if (s.agencyId === recommendedId) parts.push("Best fit");
  if (s.agencyId === chosenId) parts.push("Current agency");
  if (s.status === "paused" || s.status === "terminated") {
    return { text: [...parts, `${humanize(s.status)}, cannot receive cases`].join(" · "), className: "text-danger-fg" };
  }
  if (s.status !== "active") parts.push(humanize(s.status));
  else if (s.ineligibleReason) parts.push(INELIGIBLE_LABELS[s.ineligibleReason]);
  if (parts.length === 0) parts.push("Active");
  return { text: parts.join(" · "), className: s.agencyId === recommendedId ? "text-gold-text" : "text-muted-foreground" };
}

const SCORE_GRID = "sm:grid sm:grid-cols-[minmax(0,1fr)_70px_56px_44px_60px_120px] sm:items-center sm:gap-2";
// Below 640px each row is a small card: name, then four figures, then fit.
const SCORE_CARD = "grid grid-cols-4 gap-x-3 gap-y-2 max-sm:items-start";
const CELL = "flex flex-col text-left sm:block";
const cellLabel = (text: string) => <span className="text-xs text-muted-foreground sm:hidden">{text}</span>;

export function ScoreTable({
  scores,
  recommendedId,
  chosenId,
  selectedId,
  onSelect,
}: {
  scores: AgencyScore[];
  recommendedId?: string | null;
  chosenId?: string | null;
  selectedId?: string | null;
  onSelect?: (agencyId: string) => void;
}) {
  const rows = [...scores].sort(
    (a, b) => Number(b.eligible) - Number(a.eligible) || b.fit - a.fit || a.agencyName.localeCompare(b.agencyName)
  );
  const selectable = !!onSelect;

  return (
    <div className="overflow-x-auto rounded-[10px] border border-border">
      <div className="sm:min-w-[560px]">
        <div className={cn(SCORE_GRID, "eyebrow hidden bg-canvas px-3.5 py-[9px] tracking-[0.04em]")} aria-hidden={selectable || undefined}>
          <span>Agency</span>
          <span className="text-right" title="Smoothed recovery rate for cases like this one">Recovery</span>
          <span className="text-right" title="Cases closed in the last 90 days without an SLA breach">SLA</span>
          <span className="text-center" title="Agency specializes in the customer's segment">Spec.</span>
          <span className="text-right" title="Open cases / case cap">Load</span>
          <span>Fit</span>
        </div>
        {rows.map((s) => {
          const refused = s.status === "paused" || s.status === "terminated";
          const isSelected = selectable && selectedId === s.agencyId;
          const best = s.agencyId === recommendedId;
          const tag = rowTag(s, recommendedId, chosenId);
          const cells = (
            <>
              <span className="col-span-4 flex min-w-0 items-center gap-2.5 sm:col-span-1">
                {selectable && (
                  <input
                    type="radio"
                    name="allocate-agency"
                    checked={isSelected}
                    disabled={refused}
                    onChange={() => onSelect?.(s.agencyId)}
                    onClick={() => isSelected && onSelect?.(s.agencyId)}
                    className="size-4 shrink-0 accent-primary"
                  />
                )}
                <span className="min-w-0">
                  <span className="block truncate">{s.agencyName}</span>
                  <span className={cn("block text-xs", tag.className)}>{tag.text}</span>
                </span>
              </span>
              <span className={cn(CELL, "tabular-nums sm:text-right")}>{cellLabel("Recovery")}{pct(s.recoveryRate)}</span>
              <span className={cn(CELL, "tabular-nums sm:text-right")}>{cellLabel("SLA")}{pct(s.slaCompliance)}</span>
              <span className={cn(CELL, "sm:text-center")}>{cellLabel("Spec.")}{s.specializationMatch ? "✓" : "—"}</span>
              <span className={cn(CELL, "tabular-nums sm:text-right")}>
                {cellLabel("Load")}
                {s.load}/{s.capacity}
              </span>
              <span className="col-span-4 flex items-center gap-2 sm:col-span-1">
                <span className="text-xs text-muted-foreground sm:hidden">Fit</span>
                <Bar
                  percent={Math.round(s.fit * 100)}
                  height={5}
                  colorClass={!s.eligible ? "bg-control-border" : best ? "bg-gold" : "bg-[#C9B88F]"}
                  className="flex-1"
                />
                <span className="text-[13px] tabular-nums">{s.fit.toFixed(2)}</span>
              </span>
            </>
          );
          const rowClass = cn(
            SCORE_CARD,
            SCORE_GRID,
            "border-t border-divider px-3.5 py-3 text-sm",
            !s.eligible && "text-muted-foreground",
            refused && "bg-[#F3F0E9]",
            isSelected && "bg-[#FBF4E3]"
          );
          return selectable ? (
            <label key={s.agencyId} className={cn(rowClass, refused ? "cursor-not-allowed" : "cursor-pointer hover:bg-selected")}>
              {cells}
            </label>
          ) : (
            <div key={s.agencyId} className={rowClass}>
              {cells}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function FitLegend() {
  return (
    <p className="text-xs leading-normal text-muted-foreground">
      Fit = 45% recovery on similar cases + 25% SLA compliance + 15% specialization + 15% free capacity. Only active
      agencies under their case cap are eligible for auto-allocation.
    </p>
  );
}

// Name, fit bar and fit: the compact list in the side panel.
function FitList({ scores, recommendedId, chosenId }: { scores: AgencyScore[]; recommendedId?: string | null; chosenId?: string | null }) {
  const rows = [...scores].sort((a, b) => Number(b.eligible) - Number(a.eligible) || b.fit - a.fit);
  return (
    <ul className="flex flex-col">
      {rows.map((s) => {
        const mark = s.agencyId === (chosenId ?? recommendedId);
        return (
          <li key={s.agencyId} className="flex items-center gap-2.5 py-2">
            <span className={cn("min-w-0 flex-1 truncate text-sm", mark && "font-medium", !s.eligible && "text-muted-foreground")}>
              {s.agencyName}
            </span>
            <Bar
              percent={Math.round(s.fit * 100)}
              height={5}
              colorClass={!s.eligible ? "bg-control-border" : mark ? "bg-gold" : "bg-[#C9B88F]"}
              className="w-[90px]"
            />
            <span className="w-[34px] text-right text-[13px] tabular-nums">{s.eligible ? s.fit.toFixed(2) : "—"}</span>
          </li>
        );
      })}
    </ul>
  );
}

// ============================================
// Why this DCA? (case detail, admin only)
// ============================================
export function WhyThisDcaPanel({ caseId, version }: { caseId: string; version: number }) {
  const [state, setState] = useState<{ decisions: AllocationDecision[]; preview: AllocationPreview | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [showScores, setShowScores] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    const result = await caseApi.allocation(caseId);
    if (result.ok) setState({ decisions: result.data.decisions, preview: result.data.preview });
    else setError(result.error);
  }, [caseId]);

  useEffect(() => {
    void load();
  }, [load, version]);

  const latest = state?.decisions[0] ?? null;
  const earlier = state?.decisions.slice(1) ?? [];
  const scores = latest?.scores ?? state?.preview?.scores ?? null;
  const recommendedId = latest ? recommendedOf(latest.scores) : state?.preview?.recommendedAgencyId;

  return (
    <Panel title="Why this agency?" action={<span className="text-xs text-muted-foreground">Admin only</span>} bodyClassName="pt-1">
      <ListState loading={!state && !error} error={error} empty={false} emptyText="" onRetry={load} rows={3}>
        {state && (
          <div className="flex flex-col gap-3">
            {latest ? (
              <DecisionSummary decision={latest} />
            ) : (
              <p className="text-[13px] text-muted-foreground">
                No allocation decision yet.
                {state.preview &&
                  (state.preview.recommendedAgencyId
                    ? ` If auto-allocated now, the case would go to ${
                        state.preview.scores.find((s) => s.agencyId === state.preview?.recommendedAgencyId)?.agencyName
                      }.`
                    : ` ${state.preview.reason}.`)}
              </p>
            )}
            {scores && scores.length > 0 && (
              <>
                <FitList scores={scores} recommendedId={recommendedId} chosenId={latest?.chosenAgencyId} />
                <Button variant="ghost" size="sm" className="self-start px-0 text-gold-text hover:bg-transparent hover:text-gold-hover" onClick={() => setShowScores((v) => !v)}>
                  {showScores ? "Hide" : "Show"} all scores
                </Button>
                {showScores && (
                  <>
                    <ScoreTable scores={scores} recommendedId={recommendedId} chosenId={latest?.chosenAgencyId} />
                    <FitLegend />
                  </>
                )}
              </>
            )}
            {earlier.length > 0 && (
              <div className="border-t border-divider pt-2">
                <Button variant="ghost" size="sm" className="px-0 text-gold-text hover:bg-transparent hover:text-gold-hover" onClick={() => setShowHistory((v) => !v)}>
                  {showHistory ? "Hide" : "Show"} {earlier.length} earlier decision{earlier.length === 1 ? "" : "s"}
                </Button>
                {showHistory && (
                  <ul className="mt-1 flex flex-col">
                    {earlier.map((d) => (
                      <li key={d.id} className="border-t border-divider py-2.5 first:border-t-0">
                        <DecisionSummary decision={d} compact />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}
      </ListState>
    </Panel>
  );
}

// The engine's pick in a stored table: the best eligible fit.
function recommendedOf(scores: AgencyScore[]): string | null {
  const eligible = scores.filter((s) => s.eligible).sort((a, b) => b.fit - a.fit || a.load - b.load);
  return eligible[0]?.agencyId ?? null;
}

function DecisionSummary({ decision, compact = false }: { decision: AllocationDecision; compact?: boolean }) {
  const recommended = recommendedOf(decision.scores);
  const recommendedName = decision.scores.find((s) => s.agencyId === recommended)?.agencyName;
  const chosen = decision.scores.find((s) => s.agencyId === decision.chosenAgencyId);
  const when = formatDateTime(decision.createdAt);
  const by = decision.decidedBy?.name ?? "the enterprise";

  let headline: string;
  if (!decision.chosenAgencyId) {
    headline = `Auto-allocation found no agency (${when})`;
  } else if (decision.method === "auto") {
    headline = `Auto-allocated to ${decision.chosenAgencyName} as the best fit (${chosen?.fit.toFixed(2) ?? "—"})${
      decision.batchId ? " in a batch" : ""
    }`;
  } else {
    headline = `Allocated to ${decision.chosenAgencyName} by override`;
  }

  return (
    <div className="flex flex-col gap-0.5">
      <p className={cn(compact ? "text-[13px]" : "text-sm", "text-ink")}>{headline}</p>
      <p className="text-xs text-muted-foreground">
        {by}, {when}
        {decision.recoveryProbability !== null && <> · recovery {formatProbability(decision.recoveryProbability)} at the time</>}
      </p>
      {decision.method === "override" && (
        <p className="text-xs text-muted-foreground">
          {recommendedName && recommended !== decision.chosenAgencyId ? `The engine recommended ${recommendedName}. ` : ""}
          Reason: <span className="text-ink">“{decision.reason}”</span>
        </p>
      )}
      {!decision.chosenAgencyId && decision.reason && <p className="text-xs text-muted-foreground">{decision.reason}</p>}
    </div>
  );
}

// ============================================
// Allocation dialog (admin): auto, override with a reason, or unassign
// ============================================
export function AllocationDialog({
  c,
  open,
  onOpenChange,
  onDone,
}: {
  c: Pick<Case, "id" | "caseNumber" | "status" | "dcaAgencyId" | "overdueAmount" | "paidAmount" | "recoveryProbability"> & {
    customer?: { name: string } | null;
    dcaAgency?: { agencyName: string } | null;
  };
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // Called with the case as the server returned it.
  onDone: (updated: Case) => void | Promise<void>;
}) {
  const [preview, setPreview] = useState<AllocationPreview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<"auto" | "override" | "unassign" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    setPreview(null);
    const result = await caseApi.allocation(c.id);
    if (result.ok) setPreview(result.data.preview);
    else setLoadError(result.error);
  }, [c.id]);

  useEffect(() => {
    if (!open) return;
    setSelectedId(null);
    setReason("");
    setError(null);
    void load();
  }, [open, load]);

  const isUnassigned = c.status === "unassigned";
  const canUnassign = c.status === "allocated";
  const recommended = preview?.scores.find((s) => s.agencyId === preview.recommendedAgencyId) ?? null;
  const selected = preview?.scores.find((s) => s.agencyId === selectedId) ?? null;
  const trimmed = reason.trim();

  const run = async (mode: "auto" | "override" | "unassign") => {
    setBusy(mode);
    setError(null);
    const body =
      mode === "auto"
        ? ({ mode } as const)
        : mode === "override"
          ? ({ mode, agencyId: selectedId!, reason: trimmed } as const)
          : ({ mode, reason: trimmed } as const);
    const result = await caseApi.allocate(c.id, body);
    setBusy(null);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    if (mode === "unassign") {
      toast.success(`${c.caseNumber} is unassigned`);
    } else if (result.data.allocated) {
      toast.success(`${c.caseNumber} allocated to ${result.data.decision?.chosenAgencyName ?? "the agency"}`);
    } else {
      toast.warning(`${c.caseNumber} stays unassigned`, { description: result.data.reason ?? undefined });
    }
    onOpenChange(false);
    await onDone(result.data.case);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="gap-0 p-0 sm:max-w-[680px] sm:p-0">
        <DialogHeader className="px-4 pt-5 pr-14 sm:px-7 sm:pt-6">
          <DialogTitle className="text-[22px] sm:text-[26px]">
            {isUnassigned ? "Allocate" : "Re-allocate"} {c.caseNumber}
          </DialogTitle>
          <DialogDescription className="text-sm">
            {c.customer?.name ?? "—"} · {formatMoney(outstandingOf(c))} outstanding · recovery{" "}
            {formatProbability(c.recoveryProbability)} · {c.dcaAgency?.agencyName ? `currently ${c.dcaAgency.agencyName}` : "unassigned"}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-[18px] px-4 pt-[18px] sm:px-7">
          {loadError ? (
            <FormError message={loadError} />
          ) : !preview ? (
            <LoadingState rows={4} rowClassName="h-11" label="Loading agency scores" />
          ) : (
            <>
              {recommended ? (
                <div className="flex items-center gap-3 rounded-[10px] border border-rec-border bg-rec-bg px-4 py-3 text-sm text-rec-fg">
                  <Star className="size-[18px] shrink-0 text-gold-text" strokeWidth={1.8} aria-hidden="true" />
                  <span>
                    The engine recommends <strong className="font-semibold">{recommended.agencyName}</strong> with a fit of{" "}
                    {recommended.fit.toFixed(2)}.
                  </span>
                </div>
              ) : (
                <div className="flex items-center gap-3 rounded-[10px] border border-rec-border bg-warning-bg px-4 py-3 text-sm text-warning-fg">
                  <AlertTriangle className="size-[18px] shrink-0 text-warning" strokeWidth={1.8} aria-hidden="true" />
                  <span>{preview.reason}. Auto-allocation would leave the case unassigned.</span>
                </div>
              )}
              <fieldset className="flex flex-col gap-2.5">
                <legend className="eyebrow mb-2">Or pick an agency yourself</legend>
                <ScoreTable
                  scores={preview.scores}
                  recommendedId={preview.recommendedAgencyId}
                  chosenId={c.dcaAgencyId}
                  selectedId={selectedId}
                  onSelect={(id) => setSelectedId(id === selectedId ? null : id)}
                />
                <p className="text-xs leading-normal text-muted-foreground">
                  Fit = 45% recovery on similar cases + 25% SLA compliance + 15% specialization + 15% free capacity.
                  Paused and terminated agencies cannot receive cases; flagged or full agencies only by override.
                </p>
              </fieldset>
            </>
          )}

          {(selected || canUnassign) && (
            <div>
              <Label htmlFor="allocation-reason" className="mb-1.5 text-sm font-medium">
                Reason for {selected ? "override" : "unassigning"} <span className="text-danger">*</span>
              </Label>
              <Textarea
                id="allocation-reason"
                rows={3}
                maxLength={1000}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={
                  selected
                    ? `Why ${selected.agencyName}${recommended && selected.agencyId !== recommended.agencyId ? ` instead of ${recommended.agencyName}` : ""}?`
                    : "Why unassign the case?"
                }
              />
              <p className="mt-1.5 text-xs text-muted-foreground">
                Recorded in the audit log next to the engine&apos;s scores. Not needed for auto-allocation.
              </p>
            </div>
          )}

          <FormError message={error} />
        </div>

        <DialogFooter className="mt-[18px] flex-col-reverse gap-2.5 border-t border-divider px-4 pt-4 pb-5 sm:flex-row sm:items-center sm:justify-between sm:px-7 sm:pt-5 sm:pb-6">
          <div className="flex">
            {canUnassign && (
              <Button variant="destructive" disabled={!!busy || !trimmed} onClick={() => run("unassign")}>
                {busy === "unassign" ? "Unassigning…" : "Unassign"}
              </Button>
            )}
          </div>
          <div className="flex flex-col-reverse gap-2.5 sm:flex-row">
            <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={!!busy}>
              Cancel
            </Button>
            <Button
              variant={isUnassigned ? "outline" : "default"}
              disabled={!!busy || !selected || !trimmed || selected.agencyId === c.dcaAgencyId}
              onClick={() => run("override")}
            >
              {busy === "override" ? "Allocating…" : selected ? `Allocate to ${selected.agencyName}` : "Allocate to selected agency"}
            </Button>
            {isUnassigned && (
              <Button disabled={!!busy || !preview} onClick={() => run("auto")}>
                {busy === "auto" ? "Allocating…" : "Auto-allocate"}
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ============================================
// Batch results (Cases page)
// ============================================
export function BatchResultsDialog({
  report,
  onOpenChange,
}: {
  report: BatchReport | null;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={!!report} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Auto-allocation results</DialogTitle>
          <DialogDescription>
            {report &&
              `${report.allocated.length} allocated, ${report.unallocated.length} left unassigned${
                report.skipped.length > 0 ? `, ${report.skipped.length} skipped (not unassigned)` : ""
              }. Cases are handled from the highest priority down.`}
          </DialogDescription>
        </DialogHeader>
        {report && (
          <div className="flex max-h-[55vh] flex-col gap-4 overflow-y-auto">
            {report.allocated.length === 0 && report.unallocated.length === 0 && (
              <EmptyState>There were no unassigned cases to allocate.</EmptyState>
            )}
            {report.allocated.length > 0 && (
              <section>
                <h3 className="eyebrow mb-1.5">Allocated</h3>
                <ul className="rounded-[10px] border border-border">
                  {report.allocated.map((a) => (
                    <li key={a.caseId} className="flex items-center justify-between gap-3 border-t border-divider px-3.5 py-2.5 text-sm first:border-t-0">
                      <CaseId>{a.caseNumber}</CaseId>
                      <span className="min-w-0 flex-1 truncate">{a.agencyName}</span>
                      <span className="text-[13px] text-muted-foreground tabular-nums">fit {a.fit.toFixed(2)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {report.unallocated.length > 0 && (
              <section>
                <h3 className="eyebrow mb-1.5">Left unassigned</h3>
                <ul className="rounded-[10px] border border-border">
                  {report.unallocated.map((u) => (
                    <li key={u.caseId} className="border-t border-divider px-3.5 py-2.5 text-sm first:border-t-0">
                      <CaseId>{u.caseNumber}</CaseId>
                      <p className="text-[13px] text-muted-foreground">{u.reason}</p>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
        <DialogFooter>
          <Button onClick={() => onOpenChange(false)}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

