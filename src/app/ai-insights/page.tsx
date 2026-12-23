"use client";

// Recovery Insights (docs/PLAN.md section 6): the engine's recovery
// probability per open case, the actions the workflow allows on each, and
// (admin) the prediction accuracy panel. The URL stays /ai-insights.
import { useState, useEffect, useMemo, useCallback } from "react";
import Link from "next/link";
import { DashboardLayout } from "@/components/DashboardLayout";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertCircle,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Gavel,
  Mail,
  Phone,
  RefreshCw,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { CaseId, KpiTile, PageHeader, Panel } from "@/components/shared/page";
import { Bar, PriorityPill, SlaStatus, StatusDot, Tag, WorkflowTag, type Tone } from "@/components/shared/status";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { useAppData } from "@/lib/data/app-data-context";
import { useAuth } from "@/lib/auth/auth-context";
import { probabilityPercent } from "@/components/cases/engine-panels";
import { formatInr, formatPercent, formatShare } from "@/lib/format";
import { caseApi } from "@/lib/data/case-api";
import { governanceApi, type PredictionAccuracy } from "@/lib/data/governance-api";
import type { Case, CaseStatus } from "@/lib/data/types";
import { allowedTransitions, type WorkflowActor } from "@/lib/workflow/case-workflow";
import { cn } from "@/lib/utils";

type InsightCase = {
  id: string;
  caseNumber: string;
  customer: string;
  customerEmail: string;
  customerPhone: string;
  amount: number;
  prob: number;
  importance: "healthy" | "attention" | "warning" | "critical";
  riskFactors: { factor: string; severity: string }[];
  raw: Case;
};

const ITEMS_PER_PAGE = 4;

const formatAmount = formatInr;

const share = (part: number, whole: number) => (whole > 0 ? `${formatPercent((part / whole) * 100)} of scored cases` : "No scored cases");

// Summary of the engine's probabilities over the open cases it has scored.
function computeSummary(data: ReturnType<typeof useAppData>["data"]) {
  const scored = (data?.cases ?? [])
    .map(c => ({ c, p: probabilityPercent(c.recoveryProbability) }))
    .filter((x): x is { c: Case; p: number } => x.p !== null);
  const totalProb = scored.reduce((sum, x) => sum + x.p, 0);
  return {
    totalAnalyzed: scored.length,
    highConfidence: scored.filter(x => x.p >= 80).length,
    mediumConfidence: scored.filter(x => x.p >= 50 && x.p < 80).length,
    lowConfidence: scored.filter(x => x.p < 50).length,
    avgRecoveryProb: scored.length > 0 ? Math.round((totalProb / scored.length) * 10) / 10 : 0,
    predictedRecovery: scored.reduce((sum, x) => sum + parseFloat(x.c.overdueAmount || "0") * (x.p / 100), 0),
  };
}

// Headline for the alert strip.
function computeInsightState(data: ReturnType<typeof useAppData>["data"]) {
  if (!data?.cases) {
    return { state: "normal" as const, message: "" };
  }

  const scored = data.cases.filter(c => probabilityPercent(c.recoveryProbability) !== null);
  const lowConfidenceCases = scored.filter(c => probabilityPercent(c.recoveryProbability)! < 50);
  const lowConfidenceAmount = lowConfidenceCases.reduce((sum, c) => sum + parseFloat(c.overdueAmount || "0"), 0);
  const criticalCases = data.cases.filter(c => c.priority === "critical" || c.slaStatus === "breached");
  const avgProb = scored.length > 0
    ? scored.reduce((sum, c) => sum + probabilityPercent(c.recoveryProbability)!, 0) / scored.length
    : 0;

  if (lowConfidenceCases.length > 0 && lowConfidenceAmount > 100000) {
    return {
      state: "crisis" as const,
      message: `${lowConfidenceCases.length} case(s) below 50% recovery probability. ${formatAmount(lowConfidenceAmount)} at elevated risk.`,
    };
  }
  if (criticalCases.length > 0) {
    return {
      state: "risk" as const,
      message: `${criticalCases.length} case(s) critical or past their SLA.`,
    };
  }
  return {
    state: "normal" as const,
    message: `${formatPercent(avgProb)} average recovery probability across open cases.`,
  };
}

const getImportanceFromProbability = (prob: number): InsightCase["importance"] => {
  if (prob >= 75) return "healthy";
  if (prob >= 55) return "attention";
  if (prob >= 35) return "warning";
  return "critical";
};

const STRIP_STYLE = {
  crisis: { box: "border-danger-border bg-alert-bg text-alert-fg", icon: "text-danger" },
  risk: { box: "border-rec-border bg-warning-bg text-warning-fg", icon: "text-warning" },
} as const;

const IMPORTANCE_META: Record<InsightCase["importance"], { tone: Tone; label: string; prob: string }> = {
  critical: { tone: "danger", label: "Critical", prob: "text-danger-fg" },
  warning: { tone: "warning", label: "Needs attention", prob: "text-warning-fg" },
  attention: { tone: "neutral", label: "Watch", prob: "text-ink" },
  healthy: { tone: "success", label: "Healthy", prob: "text-success-fg" },
};

function severityTone(severity: string): Tone {
  if (severity === "critical" || severity === "high") return "danger";
  if (severity === "medium") return "warning";
  return "neutral";
}

const statusLabel = (status: string) => {
  const text = status.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
};

// Predicted vs actual recovery by band (admin only).
function AccuracyPanel() {
  const [accuracy, setAccuracy] = useState<PredictionAccuracy | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    setAccuracy(null);
    void governanceApi.accuracy().then((result) => {
      if (result.ok) setAccuracy(result.data.accuracy);
      else setError(result.error);
    });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const pct = formatShare;

  return (
    <Panel
      title="Prediction accuracy"
      description={accuracy ? `${accuracy.cases} final cases` : undefined}
      divided
    >
      <div className="space-y-4 p-5">
        {error ? (
          <ErrorState message={`Prediction accuracy could not be loaded. ${error}`} onRetry={load} />
        ) : !accuracy ? (
          <LoadingState rows={4} rowClassName="h-9" label="Loading prediction accuracy" />
        ) : (
          <>
            <div className="relative -mx-5 overflow-x-auto px-5">
              <table className="w-full min-w-[520px] text-sm">
                <thead>
                  <tr className="border-b border-divider">
                    <th className="eyebrow py-2 pr-3 text-left">Predicted band</th>
                    <th className="eyebrow px-3 py-2 text-right">Cases</th>
                    <th className="eyebrow px-3 py-2 text-right">Recovered</th>
                    <th className="eyebrow px-3 py-2 text-right">Mean predicted</th>
                    <th className="eyebrow py-2 pl-3 text-right">Actual</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-divider">
                  {accuracy.bands.map((band) => (
                    <tr key={band.label}>
                      <td className="py-2.5 pr-3 font-medium">{band.label}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{band.cases}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{band.cases ? band.recovered : "–"}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{pct(band.predicted)}</td>
                      <td className="py-2.5 pl-3 text-right font-medium tabular-nums">{pct(band.actual)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-[13px]">
              <span>
                <span className="text-muted-foreground">Brier score: </span>
                <span className="font-medium tabular-nums">{accuracy.brierScore === null ? "–" : accuracy.brierScore.toFixed(4)}</span>
                <span className="text-muted-foreground"> (lower is better; 0.25 is a coin flip)</span>
              </span>
              <span>
                <span className="text-muted-foreground">Left out (cold start): </span>
                <span className="font-medium tabular-nums">{accuracy.excludedColdStart}</span>
                <span className="text-muted-foreground">
                  {" "}predictions made when fewer than {accuracy.minTrainingCases} cases had finished
                </span>
              </span>
            </div>
            <p className="text-xs text-muted-foreground">{accuracy.method}</p>
          </>
        )}
      </div>
    </Panel>
  );
}

export default function IntelligencePage() {
  const { data, isLoading, error: dataError, refresh, caseChanged } = useAppData();
  // Actions follow the case workflow (docs/PLAN.md section 6): each button
  // shows only when the server will accept it from this user.
  const { user, isAdmin } = useAuth();
  const actor: WorkflowActor | null = user
    ? { id: user.id, role: user.role, agencyId: user.agencyId ?? null }
    : null;

  const computedInsight = useMemo(() => computeInsightState(data), [data]);
  const summary = useMemo(() => computeSummary(data), [data]);

  const [cases, setCases] = useState<InsightCase[]>([]);
  const [expandedCards, setExpandedCards] = useState<Set<string>>(new Set());
  const [selectedCase, setSelectedCase] = useState<InsightCase | null>(null);
  const [isDetailsOpen, setIsDetailsOpen] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [lastUpdated, setLastUpdated] = useState(new Date());
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isRecomputing, setIsRecomputing] = useState(false);
  const [busyCaseId, setBusyCaseId] = useState<string | null>(null);

  // First load (no data yet) shows skeletons; a failed first load shows Retry.
  const firstLoad = !data && isLoading;
  const loadFailed = !data && !isLoading && Boolean(dataError);

  // Open cases the engine has scored, lowest recovery probability first.
  useEffect(() => {
    if (!data?.cases) return;
    const transformed: InsightCase[] = data.cases
      .filter(c => c.recoveryProbability !== null)
      .map(c => {
        const prob = probabilityPercent(c.recoveryProbability) ?? 0;
        return {
          id: c.id,
          caseNumber: c.caseNumber,
          customer: c.customer?.name || "Unknown",
          customerEmail: c.customer?.email || "",
          customerPhone: c.customer?.phone || "",
          amount: parseFloat(c.overdueAmount),
          prob,
          importance: getImportanceFromProbability(prob),
          riskFactors: c.customer?.riskLevel
            ? [{ factor: `Risk level: ${c.customer.riskLevel}`, severity: c.customer.riskLevel === "critical" ? "critical" : c.customer.riskLevel === "high" ? "high" : "medium" }]
            : [{ factor: "Standard risk", severity: "low" }],
          raw: c,
        };
      })
      .sort((a, b) => a.prob - b.prob);
    setCases(transformed);
    setLastUpdated(new Date());
  }, [data?.cases]);

  const totalPages = Math.ceil(cases.length / ITEMS_PER_PAGE);
  const paginatedCases = useMemo(() => {
    const start = (currentPage - 1) * ITEMS_PER_PAGE;
    return cases.slice(start, start + ITEMS_PER_PAGE);
  }, [cases, currentPage]);

  const toggleExpand = (id: string) => {
    setExpandedCards(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const targetsOf = (c: Case): CaseStatus[] => (actor ? allowedTransitions(c, actor).map(t => t.to) : []);

  const changeStatus = async (item: InsightCase, status: CaseStatus, done: string) => {
    setBusyCaseId(item.id);
    const result = await caseApi.changeStatus(item.id, status);
    setBusyCaseId(null);
    if (!result.ok) {
      toast.error(`${item.caseNumber}: not changed`, { description: result.error });
      return;
    }
    caseChanged(result.data.case);
    toast.success(`${item.caseNumber}: ${done}`);
  };

  const openDetails = (item: InsightCase) => {
    setSelectedCase(item);
    setIsDetailsOpen(true);
  };

  // Reload the scoped data.
  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    await refresh();
    setIsRefreshing(false);
  }, [refresh]);

  // Rescore every open case (POST /api/engine/recompute, admin).
  const handleRecompute = async () => {
    setIsRecomputing(true);
    const result = await governanceApi.recomputeEngine();
    setIsRecomputing(false);
    if (!result.ok) {
      toast.error("Recompute failed", { description: result.error });
      return;
    }
    const s = result.data.summary;
    toast.success("Recovery probabilities recomputed", {
      description: `${s.openCases} open case(s) from ${s.trainingCases} final case(s): ${s.probabilitiesChanged} probability and ${s.ranksChanged} priority change(s)`,
    });
    await refresh();
  };

  const criticalCount = cases.filter(c => c.importance === "critical").length;

  return (
    <DashboardLayout>
      <div className="flex flex-col gap-[22px]">
        <PageHeader
          eyebrow="Recovery engine"
          title="Recovery insights"
          description={
            data
              ? `Predictions and risk for ${summary.totalAnalyzed} scored open cases · updated ${lastUpdated.toLocaleTimeString()}`
              : "Predictions and risk for the open cases"
          }
          actions={
            <>
              <Button variant="outline" onClick={() => void handleRefresh()} disabled={isRefreshing}>
                <RefreshCw className={cn(isRefreshing && "animate-spin")} aria-hidden="true" />
                Refresh
              </Button>
              {isAdmin && (
                <Button onClick={() => void handleRecompute()} disabled={isRecomputing}>
                  {isRecomputing ? "Recomputing..." : "Run prediction model"}
                </Button>
              )}
            </>
          }
        />

        {loadFailed && (
          <ErrorState message={`Recovery insights could not be loaded. ${dataError}`} onRetry={() => void refresh()} />
        )}

        {/* Alert strip: only when cases are at risk. */}
        {firstLoad ? (
          <div className="h-[50px] animate-pulse rounded-[10px] bg-divider" aria-hidden="true" />
        ) : (
          computedInsight.state !== "normal" && (
            <div
              role="status"
              className={cn(
                "flex items-center gap-3 rounded-[10px] border px-[18px] py-3.5 text-sm",
                STRIP_STYLE[computedInsight.state].box
              )}
            >
              {computedInsight.state === "crisis" ? (
                <AlertCircle className={cn("size-[18px] shrink-0", STRIP_STYLE.crisis.icon)} strokeWidth={1.8} aria-hidden="true" />
              ) : (
                <AlertTriangle className={cn("size-[18px] shrink-0", STRIP_STYLE.risk.icon)} strokeWidth={1.8} aria-hidden="true" />
              )}
              <span className="font-medium">{computedInsight.message}</span>
            </div>
          )
        )}

        {/* Summary tiles */}
        <section aria-label="Key figures" className="grid grid-cols-2 gap-2.5 sm:grid-cols-[repeat(auto-fit,minmax(min(100%,200px),1fr))] sm:gap-3.5">
          {firstLoad || loadFailed ? (
            Array.from({ length: 4 }, (_, i) => (
              <div key={i} className="h-[92px] animate-pulse rounded-lg bg-divider sm:h-[122px]" aria-hidden="true" />
            ))
          ) : (
            <>
              <KpiTile
                label="High confidence (80% or more)"
                value={summary.highConfidence.toLocaleString()}
                note={share(summary.highConfidence, summary.totalAnalyzed)}
              />
              <KpiTile
                label="Medium confidence (50–80%)"
                value={summary.mediumConfidence.toLocaleString()}
                note={share(summary.mediumConfidence, summary.totalAnalyzed)}
              />
              <KpiTile
                label="Low confidence (below 50%)"
                value={summary.lowConfidence.toLocaleString()}
                note={share(summary.lowConfidence, summary.totalAnalyzed)}
                tone={summary.lowConfidence > 0 ? "negative" : "muted"}
              />
              <KpiTile
                label="Predicted recovery"
                value={formatAmount(summary.predictedRecovery)}
                note={`${formatPercent(summary.avgRecoveryProb)} average probability`}
              />
            </>
          )}
        </section>

        {isAdmin && <AccuracyPanel />}

        {/* Cases, lowest recovery probability first */}
        <Panel
          title="Cases by recovery probability"
          description="Lowest probability first. Probabilities come from the recovery engine, trained on this enterprise's final cases; the case page shows the factors."
          action={criticalCount > 0 ? <Tag tone="danger">{criticalCount} critical</Tag> : undefined}
          divided
        >
          {firstLoad ? (
            <LoadingState rows={4} rowClassName="h-24" className="p-5" label="Loading cases" />
          ) : loadFailed ? (
            <div className="p-5">
              <ErrorState message="The cases could not be loaded." onRetry={() => void refresh()} />
            </div>
          ) : cases.length === 0 ? (
            <div className="p-5">
              <EmptyState>The engine has not scored any open case yet.</EmptyState>
            </div>
          ) : (
            <ul className="divide-y divide-divider">
              {paginatedCases.map((item) => {
                const meta = IMPORTANCE_META[item.importance];
                const isExpanded = expandedCards.has(item.id);
                const targets = targetsOf(item.raw);
                const busy = busyCaseId === item.id;

                return (
                  <li key={item.id} className={cn("px-5 py-[18px]", item.importance === "critical" && "bg-selected")}>
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusDot tone={meta.tone}>
                            <span className="font-medium text-ink">{item.customer}</span>
                          </StatusDot>
                          <CaseId>{item.caseNumber}</CaseId>
                          <WorkflowTag>{statusLabel(item.raw.status)}</WorkflowTag>
                        </div>
                        <p className="font-serif text-[26px] leading-tight tabular-nums">{formatInr(item.amount)}</p>
                        {(item.customerPhone || item.customerEmail) && (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            {item.customerPhone && (
                              <Button variant="outline" size="sm" asChild>
                                <a href={`tel:${item.customerPhone}`}>
                                  <Phone aria-hidden="true" /> Call
                                </a>
                              </Button>
                            )}
                            {item.customerEmail && (
                              <Button variant="outline" size="sm" asChild>
                                <a href={`mailto:${item.customerEmail}?subject=Regarding Case ${item.caseNumber}`}>
                                  <Mail aria-hidden="true" /> Email
                                </a>
                              </Button>
                            )}
                          </div>
                        )}
                      </div>
                      <div className="w-full max-w-[220px] space-y-2 sm:text-right">
                        <p className="eyebrow">Recovery probability</p>
                        <div className="flex items-center gap-3">
                          <Bar percent={item.prob} className="flex-1" />
                          <span className={cn("font-serif text-xl tabular-nums", meta.prob)}>{formatPercent(item.prob)}</span>
                        </div>
                        <SlaStatus status={item.raw.slaStatus} />
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="mt-4 grid grid-cols-1 gap-4 border-t border-divider pt-4 md:grid-cols-3">
                        <div className="space-y-2">
                          <p className="eyebrow">Risk factors</p>
                          <div className="flex flex-wrap gap-1.5">
                            {item.riskFactors.map((rf) => (
                              <Tag key={rf.factor} tone={severityTone(rf.severity)}>{rf.factor}</Tag>
                            ))}
                          </div>
                        </div>
                        <div className="space-y-2">
                          <p className="eyebrow">Priority</p>
                          <PriorityPill priority={item.raw.priority} score={item.raw.priorityScore} />
                        </div>
                        <div className="space-y-2">
                          <p className="eyebrow">Ageing</p>
                          <p className="text-sm">
                            {item.raw.agingDays} days past due
                            {item.raw.dcaAgency && ` · ${item.raw.dcaAgency.agencyName}`}
                          </p>
                        </div>
                      </div>
                    )}

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                      <Button variant="ghost" size="sm" onClick={() => toggleExpand(item.id)} aria-expanded={isExpanded}>
                        {isExpanded ? (
                          <><ChevronUp aria-hidden="true" /> Less</>
                        ) : (
                          <><ChevronDown aria-hidden="true" /> More</>
                        )}
                      </Button>

                      <div className="flex flex-wrap gap-2">
                        <Button variant="outline" size="sm" onClick={() => openDetails(item)}>
                          View details
                        </Button>
                        <Button variant="outline" size="sm" asChild>
                          <Link href={`/cases/${item.id}`}>
                            Open case <ExternalLink aria-hidden="true" />
                          </Link>
                        </Button>
                        {targets.includes("legal_review") && (
                          <Button
                            size="sm"
                            variant="destructive"
                            disabled={busy}
                            onClick={() => void changeStatus(item, "legal_review", "sent to legal review")}
                          >
                            <Gavel aria-hidden="true" />
                            Legal action
                          </Button>
                        )}
                        {targets.includes("escalated") && (
                          <Button
                            size="sm"
                            variant="destructive"
                            disabled={busy}
                            onClick={() => void changeStatus(item, "escalated", "escalated")}
                          >
                            <Zap aria-hidden="true" />
                            Escalate
                          </Button>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {!firstLoad && !loadFailed && cases.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-divider px-[18px] py-3 text-[13px] text-muted-foreground">
              <span>
                Showing {(currentPage - 1) * ITEMS_PER_PAGE + 1}–{Math.min(currentPage * ITEMS_PER_PAGE, cases.length)} of {cases.length}
              </span>
              {totalPages > 1 && (
                <div className="flex items-center gap-1.5">
                  <Button variant="outline" size="sm" disabled={currentPage === 1} onClick={() => setCurrentPage(p => p - 1)}>
                    Previous
                  </Button>
                  <span className="px-2 tabular-nums">
                    Page {currentPage} of {totalPages}
                  </span>
                  <Button variant="outline" size="sm" disabled={currentPage === totalPages} onClick={() => setCurrentPage(p => p + 1)}>
                    Next
                  </Button>
                </div>
              )}
            </div>
          )}
        </Panel>

        {/* View details dialog */}
        <Dialog open={isDetailsOpen} onOpenChange={setIsDetailsOpen}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>Case details</DialogTitle>
              {selectedCase && <CaseId>{selectedCase.caseNumber}</CaseId>}
            </DialogHeader>
            {selectedCase && (
              <div className="space-y-4">
                <div className="rounded-md border border-divider bg-canvas p-4">
                  <p className="eyebrow mb-2">Customer</p>
                  <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <dt className="text-xs text-muted-foreground">Name</dt>
                      <dd className="text-sm font-medium">{selectedCase.customer}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Amount</dt>
                      <dd className="text-sm font-medium tabular-nums">{formatInr(selectedCase.amount)}</dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-xs text-muted-foreground">Email</dt>
                      <dd className="truncate text-sm">{selectedCase.customerEmail || "–"}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Phone</dt>
                      <dd className="text-sm">{selectedCase.customerPhone || "–"}</dd>
                    </div>
                  </dl>
                </div>

                <div className="rounded-md border border-divider bg-canvas p-4">
                  <p className="eyebrow mb-2">Recovery engine</p>
                  <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <dt className="text-xs text-muted-foreground">Recovery probability</dt>
                      <dd className="flex items-center gap-2">
                        <Bar percent={selectedCase.prob} className="flex-1" />
                        <span className="text-sm font-medium tabular-nums">{formatPercent(selectedCase.prob)}</span>
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Priority</dt>
                      <dd><PriorityPill priority={selectedCase.raw.priority} score={selectedCase.raw.priorityScore} /></dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Status</dt>
                      <dd><WorkflowTag>{statusLabel(selectedCase.raw.status)}</WorkflowTag></dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">SLA</dt>
                      <dd><SlaStatus status={selectedCase.raw.slaStatus} /></dd>
                    </div>
                  </dl>
                </div>

                <div>
                  <p className="eyebrow mb-2">Risk factors</p>
                  <ul className="space-y-2">
                    {selectedCase.riskFactors.map((rf, i) => (
                      <li key={i} className="flex items-center justify-between gap-2 rounded-md border border-divider px-3 py-2">
                        <span className="text-sm">{rf.factor}</span>
                        <Tag tone={severityTone(rf.severity)}>{statusLabel(rf.severity)}</Tag>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="flex flex-wrap gap-2 pt-2">
                  {selectedCase.customerPhone && (
                    <Button variant="outline" className="flex-1" asChild>
                      <a href={`tel:${selectedCase.customerPhone}`}>
                        <Phone aria-hidden="true" /> Call
                      </a>
                    </Button>
                  )}
                  {selectedCase.customerEmail && (
                    <Button variant="outline" className="flex-1" asChild>
                      <a href={`mailto:${selectedCase.customerEmail}?subject=Regarding Case ${selectedCase.caseNumber}`}>
                        <Mail aria-hidden="true" /> Email
                      </a>
                    </Button>
                  )}
                  <Button className="flex-1" asChild>
                    <Link href={`/cases/${selectedCase.id}`}>
                      Open case <ExternalLink aria-hidden="true" />
                    </Link>
                  </Button>
                </div>
              </div>
            )}
          </DialogContent>
        </Dialog>
      </div>
    </DashboardLayout>
  );
}
