"use client";

// Automation (admin only): the "if X then Y" rules the daily SLA job runs,
// the SLA policies per priority, a button to run the job now, and the
// Integrations tab (ingestion API keys, reset demo data).
import { useCallback, useEffect, useState } from "react";
import { Pencil, Play, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { DashboardLayout } from "@/components/DashboardLayout";
import { formatDateTime } from "@/components/cases/case-display";
import { RuleBuilderDialog } from "@/components/automation/rule-builder";
import { SlaPoliciesEditor } from "@/components/automation/sla-policies";
import { IntegrationsTab } from "@/components/automation/integrations";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { PageHeader, Panel } from "@/components/shared/page";
import { StatusDot, Tag } from "@/components/shared/status";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { governanceApi, type DailyRunSummary, type RuleDto } from "@/lib/data/governance-api";
import { formatPercent } from "@/lib/format";

type RuleRun = DailyRunSummary["rules"][number];

function runLine(r: RuleRun): string {
  const parts = [
    r.escalated && `${r.escalated} escalated`,
    r.flaggedForReview && `${r.flaggedForReview} flagged for review`,
    r.movedToNegotiating && `${r.movedToNegotiating} moved to negotiating`,
    r.agenciesFlagged.length && `${r.agenciesFlagged.map((a) => `${a.agencyName} (${formatPercent(a.compliance)})`).join(", ")} flagged`,
    r.notifications && `${r.notifications} notification(s)`,
  ].filter(Boolean);
  return `${r.matched} matched${parts.length ? `; ${parts.join(", ")}` : "; no changes"}`;
}

export default function AutomationPage() {
  const [rules, setRules] = useState<RuleDto[]>([]);
  const [rulesLoaded, setRulesLoaded] = useState(false);
  const [rulesError, setRulesError] = useState<string | null>(null);
  const [minAgencyCases, setMinAgencyCases] = useState(10);
  const [editing, setEditing] = useState<RuleDto | null>(null);
  const [builderOpen, setBuilderOpen] = useState(false);
  const [deleting, setDeleting] = useState<RuleDto | null>(null);
  const [running, setRunning] = useState(false);
  const [lastRun, setLastRun] = useState<DailyRunSummary | null>(null);

  const load = useCallback(async () => {
    const result = await governanceApi.rules();
    if (!result.ok) {
      setRulesError(result.error);
      return;
    }
    setRulesError(null);
    setRulesLoaded(true);
    setRules(result.data.rules);
    setMinAgencyCases(result.data.notes.agencyComplianceMinCases);
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const toggle = async (rule: RuleDto, active: boolean) => {
    const result = await governanceApi.updateRule(rule.id, { active });
    if (!result.ok) toast.error("The rule was not changed", { description: result.error });
    load();
  };

  const remove = async () => {
    if (!deleting) return;
    const result = await governanceApi.deleteRule(deleting.id);
    setDeleting(null);
    if (!result.ok) toast.error("The rule was not deleted", { description: result.error });
    else toast.success("Rule deleted");
    load();
  };

  const runNow = async () => {
    setRunning(true);
    const result = await governanceApi.runSlaJob();
    setRunning(false);
    if (!result.ok) {
      toast.error("The SLA job did not run", { description: result.error });
      return;
    }
    setLastRun(result.data.summary);
    const t = result.data.summary.totals;
    toast.success("SLA job finished", {
      description: `${t.alertsCreated} alert(s), ${t.escalated} escalated, ${t.notificationsCreated} notification(s)`,
    });
    load();
  };

  return (
    <DashboardLayout requiredRole="enterprise_admin">
      <div className="flex flex-col gap-[22px]">
        <PageHeader
          eyebrow="Admin"
          title="Automation"
          description="Rules and SLA policies. The SLA job runs them every day at 05:00 UTC."
          actions={
            <Button onClick={runNow} disabled={running}>
              <Play aria-hidden="true" /> {running ? "Running…" : "Run SLA job now"}
            </Button>
          }
        />

        {lastRun && (
          <Panel title="Last run" description={formatDateTime(lastRun.ranAt)}>
            <div className="space-y-1.5 text-sm">
              <p>
                {lastRun.openCasesChecked} open case(s) checked. SLA: {lastRun.sla.warningsRaised} warning(s),{" "}
                {lastRun.sla.breachesRaised} breach(es), {lastRun.sla.escalatedOnBreach} escalated on breach.
              </p>
              {lastRun.rules.map((r) => (
                <p key={r.ruleId} className="text-muted-foreground">
                  <span className="font-medium text-ink">{r.name}:</span> {runLine(r)}
                </p>
              ))}
              <p>
                Totals: {lastRun.totals.escalated} escalated, {lastRun.totals.flaggedForReview} flagged for review,{" "}
                {lastRun.totals.movedToNegotiating} moved to negotiating, {lastRun.totals.agenciesFlagged.length} agency(ies)
                flagged, {lastRun.totals.alertsCreated} alert(s), {lastRun.totals.notificationsCreated} notification(s).
              </p>
            </div>
          </Panel>
        )}

        <Tabs defaultValue="rules" className="gap-[22px]">
          <TabsList variant="underline">
            <TabsTrigger value="rules">Rules</TabsTrigger>
            <TabsTrigger value="policies">SLA policies</TabsTrigger>
            <TabsTrigger value="integrations">Integrations</TabsTrigger>
          </TabsList>

          <TabsContent value="rules">
            <Panel
              title="Rules"
              description="If a condition holds, the job takes the action."
              action={
                <Button variant="outline" onClick={() => { setEditing(null); setBuilderOpen(true); }}>
                  <Plus aria-hidden="true" /> New rule
                </Button>
              }
              divided
            >
              {rulesError ? (
                <div className="p-5">
                  <ErrorState message={`Rules could not be loaded. ${rulesError}`} onRetry={() => void load()} />
                </div>
              ) : !rulesLoaded ? (
                <LoadingState rows={3} rowClassName="h-24" className="p-5" label="Loading rules" />
              ) : rules.length === 0 ? (
                <div className="p-5">
                  <EmptyState>No rules yet. Add one with New rule.</EmptyState>
                </div>
              ) : (
                <ul className="divide-y divide-divider">
                  {rules.map((rule) => (
                    <li key={rule.id} className="flex flex-wrap items-start gap-4 px-5 py-4">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-medium text-ink">{rule.name}</h3>
                          <Tag tone="neutral">{rule.subject === "case" ? "Cases" : "Agencies"}</Tag>
                          {rule.seeded && <Tag tone="recommend">Default</Tag>}
                          {rule.active ? <StatusDot tone="success" className="text-xs">On</StatusDot> : <StatusDot tone="neutral" className="text-xs">Off</StatusDot>}
                        </div>
                        {rule.description && <p className="text-sm text-muted-foreground">{rule.description}</p>}
                        <p className="text-sm">
                          <span className="eyebrow mr-1.5">When</span> {rule.summary.when.join(" and ")}
                        </p>
                        <p className="text-sm">
                          <span className="eyebrow mr-1.5">Then</span> {rule.summary.then.join(", ").toLowerCase()}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {rule.lastRunAt
                            ? `Last run ${formatDateTime(rule.lastRunAt)}: ${rule.lastRunSummary ? runLine(rule.lastRunSummary as RuleRun) : "no summary"}`
                            : "Not run yet"}
                        </p>
                      </div>
                      <div className="flex items-center gap-1">
                        <Switch checked={rule.active} onCheckedChange={(v) => toggle(rule, v)} aria-label={`Rule ${rule.name} active`} className="mr-2" />
                        <Button variant="ghost" size="icon" aria-label={`Edit rule ${rule.name}`} onClick={() => { setEditing(rule); setBuilderOpen(true); }}>
                          <Pencil aria-hidden="true" />
                        </Button>
                        <Button variant="ghost" size="icon" aria-label={`Delete rule ${rule.name}`} onClick={() => setDeleting(rule)}>
                          <Trash2 aria-hidden="true" />
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </TabsContent>

          <TabsContent value="policies">
            <Panel title="SLA policies" description="Deadlines per priority.">
              <SlaPoliciesEditor />
            </Panel>
          </TabsContent>

          <TabsContent value="integrations">
            <IntegrationsTab />
          </TabsContent>
        </Tabs>
      </div>

      <RuleBuilderDialog open={builderOpen} onOpenChange={setBuilderOpen} rule={editing} minAgencyCases={minAgencyCases} onSaved={load} />

      <AlertDialog open={!!deleting} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{deleting?.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting?.seeded ? "This is a default rule; turning it off keeps it for later. " : ""}The deletion is recorded in the audit log.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className={buttonVariants({ variant: "destructive" })} onClick={remove}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </DashboardLayout>
  );
}
