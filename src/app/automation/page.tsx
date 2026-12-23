"use client";

// Automation (admin only): the "if X then Y" rules the daily SLA job runs,
// the SLA policies per priority, and a button to run the job now.
import { useCallback, useEffect, useState } from "react";
import { Pencil, Play, Plus, Trash2, Workflow } from "lucide-react";
import { toast } from "sonner";
import { DashboardLayout } from "@/components/DashboardLayout";
import { RuleBuilderDialog } from "@/components/automation/rule-builder";
import { SlaPoliciesEditor } from "@/components/automation/sla-policies";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
  const [minAgencyCases, setMinAgencyCases] = useState(10);
  const [editing, setEditing] = useState<RuleDto | null>(null);
  const [builderOpen, setBuilderOpen] = useState(false);
  const [deleting, setDeleting] = useState<RuleDto | null>(null);
  const [running, setRunning] = useState(false);
  const [lastRun, setLastRun] = useState<DailyRunSummary | null>(null);

  const load = useCallback(async () => {
    const result = await governanceApi.rules();
    if (!result.ok) {
      toast.error("Rules could not be loaded", { description: result.error });
      return;
    }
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
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-bold text-foreground">
              <Workflow className="h-6 w-6 text-primary" />
              Automation
            </h1>
            <p className="text-sm text-muted-foreground">
              Rules and SLA policies. The SLA job runs them every day at 05:00 UTC.
            </p>
          </div>
          <Button onClick={runNow} disabled={running} className="gap-2">
            <Play className="h-4 w-4" /> {running ? "Running…" : "Run SLA job now"}
          </Button>
        </div>

        {lastRun && (
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Last run ({new Date(lastRun.ranAt).toLocaleString()})</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1 text-sm">
              <p>
                {lastRun.openCasesChecked} open case(s) checked. SLA: {lastRun.sla.warningsRaised} warning(s),{" "}
                {lastRun.sla.breachesRaised} breach(es), {lastRun.sla.escalatedOnBreach} escalated on breach.
              </p>
              {lastRun.rules.map((r) => (
                <p key={r.ruleId} className="text-muted-foreground">
                  <span className="font-medium text-foreground">{r.name}:</span> {runLine(r)}
                </p>
              ))}
              <p>
                Totals: {lastRun.totals.escalated} escalated, {lastRun.totals.flaggedForReview} flagged for review,{" "}
                {lastRun.totals.movedToNegotiating} moved to negotiating, {lastRun.totals.agenciesFlagged.length} agency(ies)
                flagged, {lastRun.totals.alertsCreated} alert(s), {lastRun.totals.notificationsCreated} notification(s).
              </p>
            </CardContent>
          </Card>
        )}

        <Tabs defaultValue="rules" className="space-y-4">
          <TabsList>
            <TabsTrigger value="rules">Rules</TabsTrigger>
            <TabsTrigger value="policies">SLA policies</TabsTrigger>
          </TabsList>

          <TabsContent value="rules" className="space-y-4">
            <div className="flex justify-end">
              <Button variant="outline" className="gap-2" onClick={() => { setEditing(null); setBuilderOpen(true); }}>
                <Plus className="h-4 w-4" /> New rule
              </Button>
            </div>
            {rules.map((rule) => (
              <Card key={rule.id}>
                <CardContent className="flex flex-wrap items-start gap-4 p-5">
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-semibold text-foreground">{rule.name}</h3>
                      <Badge variant="outline">{rule.subject === "case" ? "Cases" : "Agencies"}</Badge>
                      {rule.seeded && <Badge variant="secondary">Default</Badge>}
                      {!rule.active && <Badge variant="outline" className="text-muted-foreground">Off</Badge>}
                    </div>
                    {rule.description && <p className="text-sm text-muted-foreground">{rule.description}</p>}
                    <p className="text-sm">
                      <span className="font-medium">When</span> {rule.summary.when.join(" and ")}
                    </p>
                    <p className="text-sm">
                      <span className="font-medium">Then</span> {rule.summary.then.join(", ").toLowerCase()}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {rule.lastRunAt
                        ? `Last run ${new Date(rule.lastRunAt).toLocaleString()}: ${rule.lastRunSummary ? runLine(rule.lastRunSummary as RuleRun) : "no summary"}`
                        : "Not run yet"}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Switch checked={rule.active} onCheckedChange={(v) => toggle(rule, v)} aria-label={`Rule ${rule.name} active`} />
                    <Button variant="ghost" size="icon" aria-label="Edit rule" onClick={() => { setEditing(rule); setBuilderOpen(true); }}>
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" aria-label="Delete rule" onClick={() => setDeleting(rule)}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </TabsContent>

          <TabsContent value="policies">
            <Card>
              <CardContent className="p-5">
                <SlaPoliciesEditor />
              </CardContent>
            </Card>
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
            <AlertDialogAction onClick={remove}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </DashboardLayout>
  );
}
