"use client";

// Recovery Insights (docs/PLAN.md section 6): the engine's recovery
// probability per open case, the actions the workflow allows on each, and
// (admin) the prediction accuracy panel. The URL stays /ai-insights.
import { useState, useEffect, useMemo, useCallback } from "react";
import Link from "next/link";
import { DashboardLayout } from "@/components/DashboardLayout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Brain,
  TrendingUp,
  AlertTriangle,
  AlertCircle,
  Zap,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  Info,
  Timer,
  CheckCircle2,
  Gavel,
  Target,
  Phone,
  Mail,
  RefreshCw,
  ExternalLink,
  BarChart3,
} from "lucide-react";
import { toast } from "sonner";
import { useAppData } from "@/lib/data/app-data-context";
import { useAuth } from "@/lib/auth/auth-context";
import { probabilityPercent } from "@/components/cases/engine-panels";
import { caseApi } from "@/lib/data/case-api";
import { governanceApi, type PredictionAccuracy } from "@/lib/data/governance-api";
import type { Case, CaseStatus } from "@/lib/data/types";
import { allowedTransitions, type WorkflowActor } from "@/lib/workflow/case-workflow";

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
  timeLeft: string;
  raw: Case;
};

const ITEMS_PER_PAGE = 4;

const formatAmount = (amount: number) =>
  amount >= 1000000
    ? `₹${(amount / 1000000).toFixed(1)}M`
    : amount >= 1000
      ? `₹${(amount / 1000).toFixed(0)}K`
      : `₹${amount.toFixed(0)}`;

const share = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}% of scored cases` : "No scored cases");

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

// Headline for the insight bar.
function computeInsightState(data: ReturnType<typeof useAppData>["data"]) {
  if (!data?.cases) {
    return { state: "normal" as const, message: "Loading recovery insights..." };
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
      message: `🚨 ${lowConfidenceCases.length} case(s) below 50% recovery probability. ${formatAmount(lowConfidenceAmount)} at elevated risk.`,
    };
  }
  if (criticalCases.length > 0) {
    return {
      state: "risk" as const,
      message: `⚠ ${criticalCases.length} case(s) critical or past their SLA.`,
    };
  }
  return {
    state: "normal" as const,
    message: `${avgProb.toFixed(1)}% average recovery probability across open cases.`,
  };
}

const getImportanceFromProbability = (prob: number): InsightCase["importance"] => {
  if (prob >= 75) return "healthy";
  if (prob >= 55) return "attention";
  if (prob >= 35) return "warning";
  return "critical";
};

const insightStyles = {
  crisis: { bg: "bg-gradient-to-r from-rose-600 to-rose-500", icon: AlertCircle },
  risk: { bg: "bg-gradient-to-r from-amber-500 to-amber-400", icon: AlertTriangle },
  normal: { bg: "bg-gradient-to-r from-blue-600 to-blue-500", icon: Brain },
};

function getImportanceStyles(importance: string) {
  switch (importance) {
    case "critical":
      return { card: "border-l-4 border-l-rose-500 bg-rose-50/30", badge: "bg-rose-100 text-rose-700", prob: "text-rose-600" };
    case "warning":
      return { card: "border-l-4 border-l-amber-500 bg-amber-50/20", badge: "bg-amber-100 text-amber-700", prob: "text-amber-600" };
    case "healthy":
      return { card: "border-l-2 border-l-emerald-400 bg-emerald-50/10", badge: "bg-emerald-100 text-emerald-700", prob: "text-emerald-600" };
    default:
      return { card: "border border-slate-200 bg-white", badge: "bg-slate-100 text-slate-600", prob: "text-slate-600" };
  }
}

function getSeverityColor(severity: string) {
  switch (severity) {
    case "critical": return "bg-rose-100 text-rose-700 border-rose-200";
    case "high": return "bg-rose-50 text-rose-600 border-rose-200";
    case "medium": return "bg-amber-50 text-amber-700 border-amber-200";
    default: return "bg-slate-50 text-slate-600 border-slate-200";
  }
}

function getProbColor(prob: number) {
  if (prob >= 70) return "bg-emerald-500";
  if (prob >= 50) return "bg-amber-500";
  return "bg-rose-500";
}

const statusLabel = (status: string) => status.replace(/_/g, " ");

// Predicted vs actual recovery by band (admin only).
function AccuracyPanel() {
  const [accuracy, setAccuracy] = useState<PredictionAccuracy | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void governanceApi.accuracy().then((result) => {
      if (result.ok) setAccuracy(result.data.accuracy);
      else setError(result.error);
    });
  }, []);

  const pct = (value: number | null) => (value === null ? "–" : `${(value * 100).toFixed(1)}%`);

  return (
    <Card className="bg-white border-border shadow-sm">
      <CardHeader className="pb-3 border-b border-border/50 bg-slate-50/50">
        <CardTitle className="text-lg font-bold flex items-center gap-2">
          <BarChart3 className="h-5 w-5 text-primary" />
          Prediction accuracy
          {accuracy && (
            <Badge variant="outline" className="ml-2 text-[10px] font-bold">
              {accuracy.cases} final cases
            </Badge>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="p-4 space-y-4">
        {error ? (
          <p className="text-sm text-rose-600">{error}</p>
        ) : !accuracy ? (
          <p className="text-sm text-muted-foreground">Loading...</p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border/50 text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    <th className="text-left p-2">Predicted band</th>
                    <th className="text-right p-2">Cases</th>
                    <th className="text-right p-2">Recovered</th>
                    <th className="text-right p-2">Mean predicted</th>
                    <th className="text-right p-2">Actual</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {accuracy.bands.map((band) => (
                    <tr key={band.label}>
                      <td className="p-2 font-medium">{band.label}</td>
                      <td className="p-2 text-right">{band.cases}</td>
                      <td className="p-2 text-right">{band.cases ? band.recovered : "–"}</td>
                      <td className="p-2 text-right">{pct(band.predicted)}</td>
                      <td className="p-2 text-right font-bold">{pct(band.actual)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap gap-4 text-xs">
              <span>
                <span className="text-muted-foreground">Brier score: </span>
                <span className="font-bold">{accuracy.brierScore === null ? "–" : accuracy.brierScore.toFixed(4)}</span>
                <span className="text-muted-foreground"> (lower is better; 0.25 is a coin flip)</span>
              </span>
              <span>
                <span className="text-muted-foreground">Left out (cold start): </span>
                <span className="font-bold">{accuracy.excludedColdStart}</span>
                <span className="text-muted-foreground">
                  {" "}predictions made when fewer than {accuracy.minTrainingCases} cases had finished
                </span>
              </span>
            </div>
            <p className="text-[11px] text-muted-foreground">{accuracy.method}</p>
          </>
        )}
      </CardContent>
    </Card>
  );
}

export default function IntelligencePage() {
  const { data, refresh, caseChanged } = useAppData();
  // Actions follow the case workflow (docs/PLAN.md section 6): each button
  // shows only when the server will accept it from this user.
  const { user, isAdmin } = useAuth();
  const actor: WorkflowActor | null = user
    ? { id: user.id, role: user.role, agencyId: user.agencyId ?? null }
    : null;

  const computedInsight = useMemo(() => computeInsightState(data), [data]);
  const currentInsightStyle = insightStyles[computedInsight.state];
  const InsightIcon = currentInsightStyle.icon;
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
          timeLeft: c.slaStatus === "on-track" ? "On track" : c.slaStatus === "at-risk" ? "⚠ At risk" : "⚠ Breached",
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
    <TooltipProvider>
      <DashboardLayout>
        <div className="space-y-6">
          {/* Header */}
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-bold flex items-center gap-2 text-foreground">
                <Brain className="h-6 w-6 text-primary" />
                Recovery Insights
              </h1>
              <p className="text-sm text-muted-foreground flex items-center gap-2">
                Recovery engine predictions and risk analysis
                <span className="text-xs text-muted-foreground/70">
                  • Updated {lastUpdated.toLocaleTimeString()}
                </span>
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => void handleRefresh()} disabled={isRefreshing}>
                <RefreshCw className={`h-4 w-4 mr-2 ${isRefreshing ? "animate-spin" : ""}`} />
                Refresh
              </Button>
              {isAdmin && (
                <Button className="bg-primary hover:bg-primary/90" onClick={() => void handleRecompute()} disabled={isRecomputing}>
                  <Zap className="mr-2 h-4 w-4" />
                  {isRecomputing ? "Recomputing..." : "Run Prediction Model"}
                </Button>
              )}
            </div>
          </div>

          {/* Insight Bar */}
          <section className={`${currentInsightStyle.bg} rounded-xl p-4 shadow-lg`}>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-white/20 backdrop-blur-sm">
                <InsightIcon className="h-5 w-5 text-white" />
              </div>
              <div>
                <p className="text-white font-bold text-lg">{computedInsight.message}</p>
                <p className="text-white/80 text-sm">Based on {summary.totalAnalyzed} scored open cases</p>
              </div>
            </div>
          </section>

          {/* Summary Cards */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <Tooltip>
              <TooltipTrigger asChild>
                <Card className="bg-white border-border hover:shadow-md transition-all">
                  <CardContent className="p-4">
                    <div className="flex items-center gap-3 mb-2">
                      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
                        <CheckCircle2 className="h-4 w-4" />
                      </div>
                      <span className="text-[10px] font-bold text-muted-foreground uppercase">High Confidence</span>
                    </div>
                    <p className="text-2xl font-extrabold text-foreground">{summary.highConfidence.toLocaleString()}</p>
                    <p className="text-[10px] text-emerald-600 font-semibold">{share(summary.highConfidence, summary.totalAnalyzed)}</p>
                  </CardContent>
                </Card>
              </TooltipTrigger>
              <TooltipContent>
                <p className="text-xs">Cases with 80% or higher recovery probability</p>
              </TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Card className="bg-white border-border hover:shadow-md transition-all">
                  <CardContent className="p-4">
                    <div className="flex items-center gap-3 mb-2">
                      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
                        <AlertTriangle className="h-4 w-4" />
                      </div>
                      <span className="text-[10px] font-bold text-muted-foreground uppercase">Medium Confidence</span>
                    </div>
                    <p className="text-2xl font-extrabold text-foreground">{summary.mediumConfidence.toLocaleString()}</p>
                    <p className="text-[10px] text-amber-600 font-semibold">{share(summary.mediumConfidence, summary.totalAnalyzed)}</p>
                  </CardContent>
                </Card>
              </TooltipTrigger>
              <TooltipContent>
                <p className="text-xs">Cases with 50–80% recovery probability</p>
              </TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Card className="border-l-4 border-l-rose-500 bg-rose-50/30 hover:shadow-md transition-all">
                  <CardContent className="p-4">
                    <div className="flex items-center gap-3 mb-2">
                      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-rose-100 text-rose-600">
                        <AlertCircle className="h-4 w-4" />
                      </div>
                      <span className="text-[10px] font-bold text-muted-foreground uppercase">Low Confidence</span>
                    </div>
                    <p className="text-2xl font-extrabold text-rose-700">{summary.lowConfidence.toLocaleString()}</p>
                    <p className="text-[10px] text-rose-600 font-semibold">{share(summary.lowConfidence, summary.totalAnalyzed)}</p>
                  </CardContent>
                </Card>
              </TooltipTrigger>
              <TooltipContent>
                <p className="text-xs">Cases below 50% recovery probability</p>
              </TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Card className="bg-white border-border hover:shadow-md transition-all">
                  <CardContent className="p-4">
                    <div className="flex items-center gap-3 mb-2">
                      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                        <Target className="h-4 w-4" />
                      </div>
                      <span className="text-[10px] font-bold text-muted-foreground uppercase">Predicted Recovery</span>
                    </div>
                    <p className="text-2xl font-extrabold text-foreground">{formatAmount(summary.predictedRecovery)}</p>
                    <p className="text-[10px] text-primary font-semibold">{summary.avgRecoveryProb}% avg probability</p>
                  </CardContent>
                </Card>
              </TooltipTrigger>
              <TooltipContent>
                <p className="text-xs">Overdue amount of each open case times its recovery probability</p>
              </TooltipContent>
            </Tooltip>
          </div>

          {isAdmin && <AccuracyPanel />}

          {/* Prioritized insights */}
          <Card className="bg-white border-border shadow-sm">
            <CardHeader className="pb-3 border-b border-border/50 bg-slate-50/50">
              <CardTitle className="text-lg font-bold flex items-center gap-2">
                <TrendingUp className="h-5 w-5 text-primary" />
                Cases by recovery probability
                <Badge variant="outline" className="ml-2 text-[10px] font-bold bg-rose-50 text-rose-600 border-rose-200">
                  {criticalCount} Critical
                </Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {cases.length === 0 ? (
                <div className="p-12 text-center">
                  <CheckCircle2 className="h-12 w-12 text-emerald-500 mx-auto mb-4" />
                  <p className="text-lg font-bold text-foreground">No scored cases</p>
                  <p className="text-sm text-muted-foreground">The engine has not scored any open case yet</p>
                </div>
              ) : (
                <div className="divide-y divide-border/50">
                  {paginatedCases.map((item) => {
                    const styles = getImportanceStyles(item.importance);
                    const isCritical = item.importance === "critical";
                    const isExpanded = expandedCards.has(item.id);
                    const targets = targetsOf(item.raw);
                    const busy = busyCaseId === item.id;

                    return (
                      <div key={item.id} className={`p-5 transition-colors ${styles.card}`}>
                        <div className="flex items-start justify-between mb-4">
                          <div className="space-y-1">
                            <div className="flex items-center gap-2">
                              <span>{isCritical ? "🔴" : item.importance === "warning" ? "🟠" : "🟢"}</span>
                              <span className="font-bold text-foreground">{item.customer}</span>
                              <Badge variant="outline" className="text-[10px] font-mono">
                                {item.caseNumber}
                              </Badge>
                              <Badge variant="outline" className="text-[10px] capitalize">
                                {statusLabel(item.raw.status)}
                              </Badge>
                            </div>
                            <p className="text-2xl font-extrabold text-foreground">
                              ₹{item.amount.toLocaleString()}
                            </p>
                            <div className="flex items-center gap-2 pt-1">
                              {item.customerPhone && (
                                <a
                                  href={`tel:${item.customerPhone}`}
                                  className="flex items-center gap-1 px-2 py-1 rounded bg-emerald-100 text-emerald-700 hover:bg-emerald-200 text-[10px] font-bold"
                                >
                                  <Phone className="h-3 w-3" /> Call
                                </a>
                              )}
                              {item.customerEmail && (
                                <a
                                  href={`mailto:${item.customerEmail}?subject=Regarding Case ${item.caseNumber}`}
                                  className="flex items-center gap-1 px-2 py-1 rounded bg-blue-100 text-blue-700 hover:bg-blue-200 text-[10px] font-bold"
                                >
                                  <Mail className="h-3 w-3" /> Email
                                </a>
                              )}
                            </div>
                          </div>
                          <div className="text-right space-y-2">
                            <div className="flex items-center gap-2 justify-end">
                              <span className="text-[10px] font-bold text-muted-foreground uppercase">
                                Recovery Probability
                              </span>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <button className="focus:outline-none">
                                    <Info className="h-3.5 w-3.5 text-muted-foreground hover:text-primary transition-colors" />
                                  </button>
                                </TooltipTrigger>
                                <TooltipContent>
                                  <p className="text-xs">
                                    From the recovery engine, trained on this enterprise&apos;s final cases. The case page shows the factors.
                                  </p>
                                </TooltipContent>
                              </Tooltip>
                            </div>
                            <div className="flex items-center gap-3">
                              <div className="w-24 h-2.5 rounded-full overflow-hidden bg-slate-100">
                                <div className={`h-full ${getProbColor(item.prob)}`} style={{ width: `${item.prob}%` }} />
                              </div>
                              <span className={`text-lg font-extrabold ${styles.prob}`}>{item.prob}%</span>
                            </div>
                            <Badge className={`text-[9px] font-bold ${styles.badge}`}>{item.timeLeft}</Badge>
                          </div>
                        </div>

                        {/* Expandable content */}
                        <div className={`overflow-hidden transition-all ${isExpanded ? "max-h-[500px]" : "max-h-0"}`}>
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4 border-t border-border/50">
                            <div className="space-y-2">
                              <p className="text-[10px] font-bold text-muted-foreground uppercase flex items-center gap-1">
                                <AlertTriangle className="h-3 w-3 text-amber-500" />
                                Risk Factors
                              </p>
                              <div className="flex flex-wrap gap-1.5">
                                {item.riskFactors.map((rf) => (
                                  <Badge key={rf.factor} variant="outline" className={`text-[10px] font-medium ${getSeverityColor(rf.severity)}`}>
                                    {rf.factor}
                                  </Badge>
                                ))}
                              </div>
                            </div>
                            <div className="space-y-2">
                              <p className="text-[10px] font-bold text-muted-foreground uppercase flex items-center gap-1">
                                <Target className="h-3 w-3 text-primary" />
                                Priority
                              </p>
                              <p className="text-sm font-semibold text-foreground capitalize">
                                {item.raw.priority}
                                {item.raw.priorityScore !== null && ` · score ${item.raw.priorityScore}`}
                              </p>
                            </div>
                            <div className="space-y-2">
                              <p className="text-[10px] font-bold text-muted-foreground uppercase flex items-center gap-1">
                                <Timer className="h-3 w-3 text-primary" />
                                Ageing
                              </p>
                              <p className="text-sm font-semibold text-foreground">
                                {item.raw.agingDays} days past due
                                {item.raw.dcaAgency && ` · ${item.raw.dcaAgency.agencyName}`}
                              </p>
                            </div>
                          </div>
                        </div>

                        {/* Action Buttons */}
                        <div className="mt-4 flex items-center justify-between">
                          <Button variant="ghost" size="sm" className="text-xs h-8" onClick={() => toggleExpand(item.id)}>
                            {isExpanded ? (
                              <><ChevronUp className="h-3 w-3 mr-1" /> Less</>
                            ) : (
                              <><ChevronDown className="h-3 w-3 mr-1" /> More</>
                            )}
                          </Button>

                          <div className="flex gap-2">
                            <Button variant="outline" size="sm" className="text-xs h-8" onClick={() => openDetails(item)}>
                              View Details
                            </Button>
                            <Button variant="outline" size="sm" className="text-xs h-8" asChild>
                              <Link href={`/cases/${item.id}`}>
                                Open case <ExternalLink className="ml-1 h-3 w-3" />
                              </Link>
                            </Button>
                            {targets.includes("legal_review") && (
                              <Button
                                size="sm"
                                variant="destructive"
                                className="text-xs h-8 font-bold"
                                disabled={busy}
                                onClick={() => void changeStatus(item, "legal_review", "sent to legal review")}
                              >
                                <Gavel className="h-3 w-3 mr-1" />
                                Legal Action
                              </Button>
                            )}
                            {targets.includes("escalated") && (
                              <Button
                                size="sm"
                                className="text-xs h-8 font-bold bg-amber-500 hover:bg-amber-600"
                                disabled={busy}
                                onClick={() => void changeStatus(item, "escalated", "escalated")}
                              >
                                <Zap className="h-3 w-3 mr-1" />
                                Escalate
                              </Button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Pagination */}
              {totalPages > 1 && (
                <div className="flex items-center justify-between px-4 py-3 border-t border-border bg-slate-50/50">
                  <p className="text-xs text-muted-foreground">
                    Showing {(currentPage - 1) * ITEMS_PER_PAGE + 1} to {Math.min(currentPage * ITEMS_PER_PAGE, cases.length)} of {cases.length}
                  </p>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={currentPage === 1}
                      onClick={() => setCurrentPage(p => p - 1)}
                      className="h-8 px-2"
                    >
                      <ChevronLeft className="h-4 w-4" />
                      Prev
                    </Button>
                    <div className="flex items-center gap-1">
                      {Array.from({ length: totalPages }, (_, i) => i + 1).map(page => (
                        <Button
                          key={page}
                          variant={currentPage === page ? "default" : "outline"}
                          size="sm"
                          onClick={() => setCurrentPage(page)}
                          className="h-8 w-8 p-0"
                        >
                          {page}
                        </Button>
                      ))}
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={currentPage === totalPages}
                      onClick={() => setCurrentPage(p => p + 1)}
                      className="h-8 px-2"
                    >
                      Next
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* View Details Dialog */}
          <Dialog open={isDetailsOpen} onOpenChange={setIsDetailsOpen}>
            <DialogContent className="sm:max-w-lg">
              <DialogHeader>
                <DialogTitle className="text-lg font-bold flex items-center gap-2">
                  <Brain className="h-5 w-5 text-primary" />
                  Case Details
                  {selectedCase && (
                    <Badge variant="outline" className="ml-2 font-mono text-xs">
                      {selectedCase.caseNumber}
                    </Badge>
                  )}
                </DialogTitle>
              </DialogHeader>
              {selectedCase && (
                <div className="space-y-4">
                  <div className="p-4 rounded-lg bg-slate-50 border border-border">
                    <p className="text-xs font-bold text-muted-foreground uppercase mb-2">Customer Information</p>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <p className="text-xs text-muted-foreground">Name</p>
                        <p className="text-sm font-bold">{selectedCase.customer}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Amount</p>
                        <p className="text-sm font-bold text-rose-600">₹{selectedCase.amount.toLocaleString()}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Email</p>
                        <p className="text-sm font-medium">{selectedCase.customerEmail || "–"}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Phone</p>
                        <p className="text-sm font-medium">{selectedCase.customerPhone || "–"}</p>
                      </div>
                    </div>
                  </div>

                  <div className="p-4 rounded-lg bg-primary/5 border border-primary/20">
                    <p className="text-xs font-bold text-muted-foreground uppercase mb-2">Recovery engine</p>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <p className="text-xs text-muted-foreground">Recovery Probability</p>
                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-2 rounded-full bg-slate-200">
                            <div
                              className={`h-full rounded-full ${getProbColor(selectedCase.prob)}`}
                              style={{ width: `${selectedCase.prob}%` }}
                            />
                          </div>
                          <span className="text-sm font-bold">{selectedCase.prob}%</span>
                        </div>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Priority</p>
                        <p className="text-sm font-bold capitalize">
                          {selectedCase.raw.priority}
                          {selectedCase.raw.priorityScore !== null && ` · score ${selectedCase.raw.priorityScore}`}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Status</p>
                        <p className="text-sm font-bold capitalize">{statusLabel(selectedCase.raw.status)}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">SLA</p>
                        <p className="text-sm font-bold">{selectedCase.timeLeft}</p>
                      </div>
                    </div>
                  </div>

                  <div>
                    <p className="text-xs font-bold text-muted-foreground uppercase mb-2">Risk Factors</p>
                    <div className="space-y-2">
                      {selectedCase.riskFactors.map((rf, i) => (
                        <div key={i} className="flex items-center justify-between p-2 rounded bg-slate-50 border border-border">
                          <span className="text-sm">{rf.factor}</span>
                          <Badge className={`text-[10px] ${getSeverityColor(rf.severity)}`}>{rf.severity}</Badge>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="flex gap-2 pt-2">
                    {selectedCase.customerPhone && (
                      <Button variant="outline" className="flex-1" asChild>
                        <a href={`tel:${selectedCase.customerPhone}`}>
                          <Phone className="h-4 w-4 mr-2" /> Call
                        </a>
                      </Button>
                    )}
                    {selectedCase.customerEmail && (
                      <Button variant="outline" className="flex-1" asChild>
                        <a href={`mailto:${selectedCase.customerEmail}?subject=Regarding Case ${selectedCase.caseNumber}`}>
                          <Mail className="h-4 w-4 mr-2" /> Email
                        </a>
                      </Button>
                    )}
                    <Button className="flex-1" asChild>
                      <Link href={`/cases/${selectedCase.id}`}>
                        Open case <ExternalLink className="h-4 w-4 ml-2" />
                      </Link>
                    </Button>
                  </div>
                </div>
              )}
            </DialogContent>
          </Dialog>
        </div>
      </DashboardLayout>
    </TooltipProvider>
  );
}
