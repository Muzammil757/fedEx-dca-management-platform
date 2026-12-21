"use client";

// A DCA manager gives one of its agency's open cases to one of its agents
// (or takes it back). Shown only when canAssignAgent() allows it.
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/lib/auth/auth-context";
import { caseApi, type AgentOption } from "@/lib/data/case-api";
import type { Case } from "@/lib/data/types";
import { canAssignAgent } from "@/lib/workflow/case-workflow";
import { FormError } from "./case-display";
import type { StatusCase } from "./status-actions";

const NONE = "none";

export function AssignAgentControl({
  c,
  onChanged,
}: {
  c: StatusCase;
  onChanged: (updated: Case) => void | Promise<void>;
}) {
  const { user } = useAuth();
  const allowed =
    !!user && canAssignAgent(c, { id: user.id, role: user.role, agencyId: user.agencyId ?? null });

  const [agents, setAgents] = useState<AgentOption[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [choice, setChoice] = useState<string>(c.assignedAgentId ?? NONE);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => setChoice(c.assignedAgentId ?? NONE), [c.assignedAgentId]);

  useEffect(() => {
    if (!allowed) return;
    let cancelled = false;
    caseApi.agents().then((result) => {
      if (cancelled) return;
      if (result.ok) setAgents(result.data.agents);
      else setLoadError(result.error);
    });
    return () => {
      cancelled = true;
    };
  }, [allowed]);

  if (!allowed) return null;

  const save = async () => {
    setBusy(true);
    setError(null);
    const result = await caseApi.assignAgent(c.id, choice === NONE ? null : choice);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    const name = agents?.find((a) => a.id === choice)?.name;
    toast.success(name ? `${c.caseNumber} assigned to ${name}` : `${c.caseNumber} taken back from its agent`);
    await onChanged(result.data.case);
  };

  return (
    <div className="space-y-2">
      <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Assigned agent</p>
      {loadError ? (
        <FormError message={`Could not load your agents: ${loadError}`} />
      ) : agents === null ? (
        <Skeleton className="h-9 w-full" />
      ) : agents.length === 0 ? (
        <p className="text-xs text-muted-foreground">Your agency has no active agents.</p>
      ) : (
        <div className="flex gap-2">
          <Select value={choice} onValueChange={setChoice} disabled={busy}>
            <SelectTrigger className="h-9 flex-1">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>No agent (manager only)</SelectItem>
              {agents.map((a) => (
                <SelectItem key={a.id} value={a.id}>
                  {a.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            size="sm"
            className="h-9"
            onClick={save}
            disabled={busy || choice === (c.assignedAgentId ?? NONE)}
          >
            {busy ? "Saving..." : "Assign"}
          </Button>
        </div>
      )}
      <FormError message={error} />
    </div>
  );
}
