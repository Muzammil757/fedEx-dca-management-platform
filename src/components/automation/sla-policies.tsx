"use client";

// SLA policies per priority (admin-editable; docs/PLAN.md section 6, "SLA
// policy defaults"). Saving re-ranks the enterprise's open cases.
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ErrorState, LoadingState } from "@/components/shared/states";
import { governanceApi, type PolicyBody, type SlaPolicyDto } from "@/lib/data/governance-api";

// The daily job notifies these roles on a breach.
const NOTIFY_OPTIONS = [
  { role: "enterprise_admin", label: "Admin" },
  { role: "dca_manager", label: "DCA manager" },
] as const;

const PRIORITY_LABEL: Record<string, string> = { critical: "Critical", high: "High", medium: "Medium", low: "Low" };

const bodyOf = (p: SlaPolicyDto): PolicyBody => ({
  firstContactHours: p.firstContactHours,
  resolveHours: p.resolveHours,
  atRiskPercent: p.atRiskPercent,
  alertAtRisk: p.alertAtRisk,
  escalateOnBreach: p.escalateOnBreach,
  notifyRoles: p.notifyRoles,
});

export function SlaPoliciesEditor() {
  const [policies, setPolicies] = useState<SlaPolicyDto[]>([]);
  const [drafts, setDrafts] = useState<Record<string, PolicyBody>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = async () => {
    const result = await governanceApi.slaPolicies();
    if (!result.ok) {
      setLoadError(result.error);
      return;
    }
    setLoadError(null);
    setLoaded(true);
    setPolicies(result.data.policies);
    setDrafts(Object.fromEntries(result.data.policies.map((p) => [p.priority, bodyOf(p)])));
  };
  useEffect(() => {
    load();
  }, []);

  const edit = (priority: string, patch: Partial<PolicyBody>) =>
    setDrafts((d) => ({ ...d, [priority]: { ...d[priority]!, ...patch } }));

  const save = async (priority: string) => {
    setSaving(priority);
    const result = await governanceApi.updateSlaPolicy(priority, drafts[priority]!);
    setSaving(null);
    if (!result.ok) {
      toast.error("The policy was not saved", { description: result.error });
      return;
    }
    toast.success(`${PRIORITY_LABEL[priority]} policy saved`, { description: "Open cases were re-ranked." });
    load();
  };

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Windows start when a case is allocated. A window turns at risk once the at-risk share of it is used. Changes apply to open cases at once.
      </p>
      {loadError ? (
        <ErrorState message={`SLA policies could not be loaded. ${loadError}`} onRetry={() => void load()} />
      ) : !loaded ? (
        <LoadingState rows={4} rowClassName="h-11" label="Loading SLA policies" />
      ) : (
      <Table className="min-w-[880px]">
        <TableHeader>
          <TableRow>
            <TableHead>Priority</TableHead>
            <TableHead>First contact (hours)</TableHead>
            <TableHead>Resolve (days)</TableHead>
            <TableHead>At risk at (%)</TableHead>
            <TableHead>Alert at risk</TableHead>
            <TableHead>Escalate on breach</TableHead>
            <TableHead>Notify on breach</TableHead>
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {policies.map((p) => {
            const d = drafts[p.priority];
            if (!d) return null;
            const changed = JSON.stringify(d) !== JSON.stringify(bodyOf(p));
            return (
              <TableRow key={p.priority}>
                <TableCell className="font-medium">{PRIORITY_LABEL[p.priority]}</TableCell>
                <TableCell>
                  <Input type="number" className="w-24" min={1} max={720} value={d.firstContactHours}
                    onChange={(e) => edit(p.priority, { firstContactHours: Number(e.target.value) })} />
                </TableCell>
                <TableCell>
                  <Input type="number" className="w-24" min={1} max={365} value={Math.round(d.resolveHours / 24)}
                    onChange={(e) => edit(p.priority, { resolveHours: Number(e.target.value) * 24 })} />
                </TableCell>
                <TableCell>
                  <Input type="number" className="w-20" min={10} max={99} value={d.atRiskPercent}
                    onChange={(e) => edit(p.priority, { atRiskPercent: Number(e.target.value) })} />
                </TableCell>
                <TableCell>
                  <Switch checked={d.alertAtRisk} onCheckedChange={(v) => edit(p.priority, { alertAtRisk: v })} aria-label="Alert at risk" />
                </TableCell>
                <TableCell>
                  <Switch checked={d.escalateOnBreach} onCheckedChange={(v) => edit(p.priority, { escalateOnBreach: v })} aria-label="Escalate on breach" />
                </TableCell>
                <TableCell>
                  <div className="flex flex-col gap-1">
                    {NOTIFY_OPTIONS.map((o) => (
                      <label key={o.role} className="flex items-center gap-1.5 text-sm">
                        <Checkbox
                          checked={d.notifyRoles.includes(o.role)}
                          onCheckedChange={(on) =>
                            edit(p.priority, {
                              notifyRoles: on ? [...d.notifyRoles, o.role] : d.notifyRoles.filter((r) => r !== o.role),
                            })
                          }
                        />
                        {o.label}
                      </label>
                    ))}
                  </div>
                </TableCell>
                <TableCell>
                  <Button size="sm" disabled={!changed || saving === p.priority} onClick={() => save(p.priority)}>
                    {saving === p.priority ? "Saving…" : "Save"}
                  </Button>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      )}
    </div>
  );
}
