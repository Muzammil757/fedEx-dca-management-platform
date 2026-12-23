"use client";

// The engine on the case pages (docs/PLAN.md section 5):
// - ProbabilityCard: the recovery probability and priority, explained in
//   plain language (anyone who can see the case);
// - WhyThisDcaPanel: the allocation decisions with each agency's scores
//   (admin only; the endpoint returns 403 to DCA users);
// - AllocationDialog: auto-allocate, override with a reason, or unassign,
//   with a live preview of the score table (admin only);
// - BatchResultsDialog: what a batch auto-allocation did.
import { useCallback, useEffect, useState } from "react";
import { formatPercent, formatShare, round1 } from "@/lib/format";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Check,
  Gauge,
  Minus,
  Scale,
  Sparkles,
  UserPlus,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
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
  PRIORITY_STYLES,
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

export function probabilityTone(percent: number | null): string {
  if (percent === null) return "text-muted-foreground";
  if (percent >= 70) return "text-emerald-600";
  if (percent >= 40) return "text-amber-600";
  return "text-rose-600";
}

function probabilityBar(percent: number | null): string {
  if (percent === null) return "bg-slate-300";
  if (percent >= 70) return "bg-emerald-500";
  if (percent >= 40) return "bg-amber-500";
  return "bg-rose-500";
}

// A compact probability: number with a thin bar under it (tables).
export function ProbabilityMeter({ value }: { value: string | null }) {
  const percent = probabilityPercent(value);
  return (
    <div className="flex flex-col items-center gap-1" title={percent === null ? "Not scored yet" : `${formatPercent(percent)} chance of recovery`}>
      <span className={`text-[10px] font-bold ${probabilityTone(percent)}`}>{percent === null ? "—" : formatPercent(percent)}</span>
      <div className="h-1 w-10 overflow-hidden rounded-full bg-slate-100">
        <div className={`h-full ${probabilityBar(percent)}`} style={{ width: `${percent ?? 0}%` }} />
      </div>
    </div>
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
    <Badge
      variant="outline"
      className={`text-[9px] font-bold uppercase tracking-tighter ${PRIORITY_STYLES[priority]} ${className}`}
      title={score === null ? "Not ranked yet" : `Priority score ${score} of 100`}
    >
      {priority}
      {score !== null && <span className="ml-1 font-semibold opacity-70">{score}</span>}
    </Badge>
  );
}

const pct = (value: number) => formatShare(value);

function PointsChip({ points }: { points: number }) {
  const whole = Math.round(points);
  if (whole === 0) {
    return (
      <span className="inline-flex items-center gap-0.5 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600">
        <Minus className="h-3 w-3" /> 0 pts
      </span>
    );
  }
  const up = whole > 0;
  return (
    <span
      className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-bold ${
        up ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"
      }`}
    >
      {up ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
      {up ? "+" : "−"}
      {Math.abs(whole)} pts
    </span>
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
    <Card className="border-border bg-white shadow-sm">
      <CardHeader className="border-b border-border pb-3">
        <CardTitle className="flex items-center gap-2 text-sm font-bold">
          <Gauge className="h-4 w-4 text-primary" /> Recovery outlook
        </CardTitle>
      </CardHeader>
      <CardContent className="p-4">
        <ListState loading={!score && !error} error={error} empty={false} emptyText="" onRetry={load} rows={2}>
          {score && <ProbabilityBody score={score} />}
        </ListState>
      </CardContent>
    </Card>
  );
}

function ProbabilityBody({ score }: { score: CaseScore }) {
  const explanation = score.probability;

  if (!score.open || !explanation) {
    const stored = probabilityPercent(score.recoveryProbability);
    return (
      <p className="text-sm text-muted-foreground">
        This case is {humanize(score.status)}, so the engine no longer scores it.
        {stored !== null && <> Its last recovery probability was <span className="font-semibold text-foreground">{formatPercent(stored)}</span>.</>}
      </p>
    );
  }

  const percent = round1(explanation.probability * 100);
  const base = explanation.base;
  const factors = score.priorityFactors;

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {/* Probability */}
      <div className="space-y-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Chance of recovery</p>
          <div className="flex items-baseline gap-2">
            <span className={`text-3xl font-bold ${probabilityTone(percent)}`}>{formatPercent(percent)}</span>
            <span className="text-xs text-muted-foreground">that at least 80% of the overdue amount is paid</span>
          </div>
          <Progress value={percent} className="mt-2 h-2" aria-label={`${formatPercent(percent)} chance of recovery`} />
        </div>

        <ol className="space-y-2">
          <li className="rounded-lg border border-border bg-slate-50 p-3">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-0.5">
                <p className="text-xs font-semibold text-foreground">Starting point: similar past cases</p>
                <p className="text-[11px] text-muted-foreground">
                  {base.segment.label}.{" "}
                  {base.cases === 0
                    ? `No finished case like this yet, so the engine uses the overall rate of ${pct(base.globalRate)}.`
                    : `${base.recovered} of ${base.cases} such cases recovered, blended with the overall rate of ${pct(base.globalRate)}.`}
                </p>
              </div>
              <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-[11px] font-bold text-foreground ring-1 ring-border">
                {pct(base.probability)}
              </span>
            </div>
          </li>
          {explanation.adjustments.map((a) => (
            <li key={a.factor} className="flex items-start justify-between gap-3 rounded-lg border border-border p-3">
              <div className="space-y-0.5">
                <p className="text-xs font-semibold text-foreground">{a.text.replace(/ → .*$/, "")}</p>
                <p className="text-[11px] text-muted-foreground">
                  {FACTOR_HINTS[a.factor]}{" "}
                  <span className="font-mono">(log-odds {a.logOdds >= 0 ? "+" : "−"}{Math.abs(a.logOdds).toFixed(2)})</span>
                </p>
              </div>
              <PointsChip points={a.points} />
            </li>
          ))}
        </ol>
        {explanation.clamped && (
          <p className="text-[11px] text-muted-foreground">The result is kept between 1% and 99%.</p>
        )}
      </div>

      {/* Priority */}
      <div className="space-y-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Priority</p>
          <div className="flex items-center gap-2">
            <Badge variant="outline" className={`text-xs font-bold uppercase ${PRIORITY_STYLES[score.priority]}`}>
              {score.priority}
            </Badge>
            <span className="text-sm text-muted-foreground">
              {score.priorityScore === null ? (
                "Not ranked yet"
              ) : (
                <>
                  Score <span className="font-semibold text-foreground">{score.priorityScore}</span> of 100
                </>
              )}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {score.priorityScore === null
              ? "The rank is set right after the next change to the enterprise's cases."
              : `Ranks above about ${score.priorityScore}% of the enterprise's open cases. 90+ is critical, 70+ high, 30+ medium.`}
          </p>
        </div>
        {factors && (
          <div className="space-y-2 rounded-lg border border-border p-3">
            <p className="text-xs font-semibold text-foreground">What sets the rank</p>
            <p className="text-[11px] text-muted-foreground">Expected recovery × amount still owed × urgency.</p>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
              <dt className="text-muted-foreground">Chance of recovery</dt>
              <dd className="text-right font-semibold">{pct(factors.probability)}</dd>
              <dt className="text-muted-foreground">Amount still owed</dt>
              <dd className="text-right font-semibold">{formatMoney(factors.outstandingAmount)}</dd>
              <dt className="text-muted-foreground">Days overdue</dt>
              <dd className="text-right font-semibold">{factors.ageingDays}</dd>
              <dt className="text-muted-foreground">SLA</dt>
              <dd className="text-right font-semibold">
                {factors.slaAtRisk ? (
                  <span className="inline-flex items-center gap-1 text-amber-600">
                    <AlertTriangle className="h-3 w-3" /> {humanize(factors.slaStatus ?? "at_risk")} (×1.5)
                  </span>
                ) : (
                  "On track"
                )}
              </dd>
              <dt className="text-muted-foreground">Urgency</dt>
              <dd className="text-right font-semibold">×{factors.urgency.toFixed(2)}</dd>
            </dl>
            <p className="text-[11px] text-muted-foreground">Urgency grows with age, up to ×2 at 90 days.</p>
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
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full text-xs">
        <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-muted-foreground">
          <tr>
            <th className="px-3 py-2 text-left font-bold">Agency</th>
            <th className="px-3 py-2 text-right font-bold" title="Smoothed recovery rate for cases like this one">Recovery</th>
            <th className="px-3 py-2 text-right font-bold" title="Cases closed in the last 90 days without an SLA breach">SLA</th>
            <th className="px-3 py-2 text-center font-bold" title="Agency specializes in the customer's segment">Spec.</th>
            <th className="px-3 py-2 text-right font-bold" title="Open cases / case cap">Load</th>
            <th className="px-3 py-2 text-left font-bold">Fit</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => {
            const refused = s.status === "paused" || s.status === "terminated";
            const isSelected = selectable && selectedId === s.agencyId;
            return (
              <tr
                key={s.agencyId}
                onClick={selectable && !refused ? () => onSelect?.(s.agencyId) : undefined}
                className={`border-t border-border ${!s.eligible ? "text-muted-foreground" : ""} ${
                  selectable && !refused ? "cursor-pointer hover:bg-primary/[0.03]" : ""
                } ${isSelected ? "bg-primary/5 ring-2 ring-inset ring-primary/30" : ""} ${refused && selectable ? "opacity-60" : ""}`}
                aria-selected={isSelected || undefined}
              >
                <td className="px-3 py-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {selectable && (
                      <span
                        className={`inline-flex h-3.5 w-3.5 items-center justify-center rounded-full border ${
                          isSelected ? "border-primary bg-primary text-white" : "border-slate-300"
                        }`}
                      >
                        {isSelected && <Check className="h-2.5 w-2.5" />}
                      </span>
                    )}
                    <span className="font-semibold text-foreground">{s.agencyName}</span>
                    {s.agencyId === recommendedId && (
                      <Badge className="h-4 bg-primary/10 px-1.5 text-[9px] font-bold text-primary hover:bg-primary/10">
                        <Sparkles className="mr-0.5 h-2.5 w-2.5" /> Best fit
                      </Badge>
                    )}
                    {s.agencyId === chosenId && (
                      <Badge className="h-4 bg-emerald-100 px-1.5 text-[9px] font-bold text-emerald-700 hover:bg-emerald-100">
                        Chosen
                      </Badge>
                    )}
                    {s.status !== "active" && (
                      <Badge variant="outline" className="h-4 px-1.5 text-[9px] font-bold uppercase">
                        {s.status}
                      </Badge>
                    )}
                    {s.status === "active" && s.ineligibleReason && (
                      <Badge variant="outline" className="h-4 px-1.5 text-[9px] font-bold">
                        {INELIGIBLE_LABELS[s.ineligibleReason]}
                      </Badge>
                    )}
                  </div>
                </td>
                <td className="px-3 py-2 text-right font-semibold">{pct(s.recoveryRate)}</td>
                <td className="px-3 py-2 text-right font-semibold">{pct(s.slaCompliance)}</td>
                <td className="px-3 py-2 text-center">
                  {s.specializationMatch ? <Check className="mx-auto h-3.5 w-3.5 text-emerald-600" /> : <span>—</span>}
                </td>
                <td className="px-3 py-2 text-right font-semibold">
                  {s.load}/{s.capacity}
                </td>
                <td className="px-3 py-2">
                  <div className="flex items-center gap-2">
                    <div className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-100">
                      <div
                        className={`h-full ${s.eligible ? "bg-primary" : "bg-slate-300"}`}
                        style={{ width: `${Math.round(s.fit * 100)}%` }}
                      />
                    </div>
                    <span className="font-mono font-semibold">{s.fit.toFixed(2)}</span>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function FitLegend() {
  return (
    <p className="text-[11px] text-muted-foreground">
      Fit = 45% recovery rate on similar cases + 25% SLA compliance + 15% specialization match + 15% free capacity. Only
      active agencies under their case cap are eligible for auto-allocation.
    </p>
  );
}

// ============================================
// Why this DCA? (case detail, admin only)
// ============================================
export function WhyThisDcaPanel({ caseId, version }: { caseId: string; version: number }) {
  const [state, setState] = useState<{ decisions: AllocationDecision[]; preview: AllocationPreview | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);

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

  return (
    <Card className="border-border bg-white shadow-sm">
      <CardHeader className="border-b border-border pb-3">
        <CardTitle className="flex items-center justify-between gap-2 text-sm font-bold">
          <span className="flex items-center gap-2">
            <Scale className="h-4 w-4 text-primary" /> Why this DCA?
          </span>
          <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Enterprise only</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 p-4">
        <ListState loading={!state && !error} error={error} empty={false} emptyText="" onRetry={load} rows={2}>
          {state && (
            <>
              {latest ? (
                <DecisionSummary decision={latest} />
              ) : (
                <p className="text-sm text-muted-foreground">
                  No allocation decision yet.
                  {state.preview &&
                    (state.preview.recommendedAgencyId
                      ? ` If auto-allocated now, the case would go to ${
                          state.preview.scores.find((s) => s.agencyId === state.preview?.recommendedAgencyId)?.agencyName
                        }.`
                      : ` ${state.preview.reason}.`)}
                </p>
              )}
              {latest ? (
                <ScoreTable
                  scores={latest.scores}
                  recommendedId={recommendedOf(latest.scores)}
                  chosenId={latest.chosenAgencyId}
                />
              ) : (
                state.preview && <ScoreTable scores={state.preview.scores} recommendedId={state.preview.recommendedAgencyId} />
              )}
              <FitLegend />
              {earlier.length > 0 && (
                <div className="space-y-2 border-t border-border pt-3">
                  <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setShowHistory((v) => !v)}>
                    {showHistory ? "Hide" : "Show"} {earlier.length} earlier decision{earlier.length === 1 ? "" : "s"}
                  </Button>
                  {showHistory && (
                    <ul className="space-y-2">
                      {earlier.map((d) => (
                        <li key={d.id} className="rounded-lg border border-border p-3">
                          <DecisionSummary decision={d} compact />
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </>
          )}
        </ListState>
      </CardContent>
    </Card>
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
    <div className="space-y-1">
      <p className={`${compact ? "text-xs" : "text-sm"} font-semibold text-foreground`}>{headline}</p>
      <p className="text-[11px] text-muted-foreground">
        {by}, {when}
        {decision.recoveryProbability !== null && <> · recovery {formatProbability(decision.recoveryProbability)} at the time</>}
      </p>
      {decision.method === "override" && (
        <p className="text-[11px] text-muted-foreground">
          {recommendedName && recommended !== decision.chosenAgencyId
            ? `The engine recommended ${recommendedName}. `
            : ""}
          Reason: <span className="font-medium text-foreground">“{decision.reason}”</span>
        </p>
      )}
      {!decision.chosenAgencyId && decision.reason && (
        <p className="text-[11px] text-muted-foreground">{decision.reason}</p>
      )}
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
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg font-bold">
            <UserPlus className="h-5 w-5 text-primary" />
            {isUnassigned ? "Allocate" : "Re-allocate"} {c.caseNumber}
          </DialogTitle>
          <DialogDescription>
            {c.customer?.name ?? "—"} · {formatMoney(outstandingOf(c))} outstanding · recovery{" "}
            {formatProbability(c.recoveryProbability)} · currently {c.dcaAgency?.agencyName ?? "unassigned"}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {loadError ? (
            <FormError message={loadError} />
          ) : !preview ? (
            <div className="space-y-2">
              <Skeleton className="h-6 w-1/2" />
              <Skeleton className="h-32 w-full" />
            </div>
          ) : (
            <>
              <div className="rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm">
                {recommended ? (
                  <p>
                    <Sparkles className="mr-1 inline h-4 w-4 text-primary" />
                    The engine recommends <span className="font-semibold">{recommended.agencyName}</span> (fit{" "}
                    {recommended.fit.toFixed(2)}).
                  </p>
                ) : (
                  <p>
                    <AlertTriangle className="mr-1 inline h-4 w-4 text-amber-600" />
                    {preview.reason}. Auto-allocation would leave the case unassigned.
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  Pick an agency to choose it yourself
                </p>
                <ScoreTable
                  scores={preview.scores}
                  recommendedId={preview.recommendedAgencyId}
                  chosenId={c.dcaAgencyId}
                  selectedId={selectedId}
                  onSelect={(id) => setSelectedId(id === selectedId ? null : id)}
                />
                <FitLegend />
                <p className="text-[11px] text-muted-foreground">
                  Paused and terminated agencies cannot receive cases. Flagged or full agencies can be chosen by override.
                </p>
              </div>
            </>
          )}

          {(selected || canUnassign) && (
            <div className="space-y-1.5">
              <Label htmlFor="allocation-reason">
                Reason <span className="text-rose-600">*</span>
              </Label>
              <Textarea
                id="allocation-reason"
                rows={2}
                maxLength={1000}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={
                  selected
                    ? `Why ${selected.agencyName}${recommended && selected.agencyId !== recommended.agencyId ? ` instead of ${recommended.agencyName}` : ""}?`
                    : "Why unassign the case?"
                }
              />
              <p className="text-[11px] text-muted-foreground">
                A manual choice is recorded as an override with this reason, next to the engine&apos;s scores.
              </p>
            </div>
          )}

          <FormError message={error} />
        </div>

        <DialogFooter className="flex-wrap gap-2 sm:justify-between">
          <div className="flex gap-2">
            {canUnassign && (
              <Button variant="outline" disabled={!!busy || !trimmed} onClick={() => run("unassign")}>
                {busy === "unassign" ? "Unassigning..." : "Unassign"}
              </Button>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={!!busy}>
              Cancel
            </Button>
            {isUnassigned && (
              <Button variant="outline" disabled={!!busy || !preview} onClick={() => run("auto")}>
                <Sparkles className="mr-1 h-4 w-4" />
                {busy === "auto" ? "Allocating..." : "Auto-allocate"}
              </Button>
            )}
            <Button
              disabled={!!busy || !selected || !trimmed || selected.agencyId === c.dcaAgencyId}
              onClick={() => run("override")}
            >
              {busy === "override" ? "Allocating..." : selected ? `Allocate to ${selected.agencyName}` : "Allocate to selected"}
            </Button>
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
          <DialogTitle className="flex items-center gap-2 text-lg font-bold">
            <Sparkles className="h-5 w-5 text-primary" /> Auto-allocation results
          </DialogTitle>
          <DialogDescription>
            {report &&
              `${report.allocated.length} allocated, ${report.unallocated.length} left unassigned${
                report.skipped.length > 0 ? `, ${report.skipped.length} skipped (not unassigned)` : ""
              }. Cases are handled from the highest priority down.`}
          </DialogDescription>
        </DialogHeader>
        {report && (
          <div className="max-h-[55vh] space-y-4 overflow-y-auto">
            {report.allocated.length === 0 && report.unallocated.length === 0 && (
              <p className="rounded-lg border border-dashed border-border py-6 text-center text-sm text-muted-foreground">
                There were no unassigned cases to allocate.
              </p>
            )}
            {report.allocated.length > 0 && (
              <section className="space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">Allocated</p>
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {report.allocated.map((a) => (
                    <li key={a.caseId} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                      <span className="font-mono font-bold text-primary">{a.caseNumber}</span>
                      <span className="flex-1 truncate font-semibold">{a.agencyName}</span>
                      <span className="font-mono text-muted-foreground">fit {a.fit.toFixed(2)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {report.unallocated.length > 0 && (
              <section className="space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-amber-700">Left unassigned</p>
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {report.unallocated.map((u) => (
                    <li key={u.caseId} className="space-y-0.5 px-3 py-2 text-xs">
                      <span className="font-mono font-bold text-primary">{u.caseNumber}</span>
                      <p className="text-muted-foreground">{u.reason}</p>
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
