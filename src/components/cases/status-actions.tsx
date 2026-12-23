"use client";

// Status changes for one case. Options come only from allowedTransitions()
// (src/lib/workflow/case-workflow.ts), the same table the server enforces;
// steps that need a reason open a dialog, and server errors are shown.
import { useState } from "react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/lib/auth/auth-context";
import { caseApi } from "@/lib/data/case-api";
import type { Case } from "@/lib/data/types";
import {
  allowedTransitions,
  type AllowedTransition,
  type CaseStatus,
  type WorkflowCase,
} from "@/lib/workflow/case-workflow";
import { FormError, STATUS_META, TRANSITION_LABELS } from "./case-display";

export type StatusCase = WorkflowCase & { id: string; caseNumber: string };

const REASON_HINTS: Partial<Record<CaseStatus, string>> = {
  resolved: "Describe the negotiated settlement.",
  written_off: "Why is the balance being written off?",
  allocated: "Why is the case being reopened?",
  unassigned: "Why is the case being reopened?",
};

const DESTRUCTIVE: CaseStatus[] = ["written_off", "escalated", "legal_review"];

// The transitions the signed-in user may make on this case.
export function useAllowedTransitions(c: WorkflowCase | null | undefined): AllowedTransition[] {
  const { user } = useAuth();
  if (!c || !user) return [];
  return allowedTransitions(c, { id: user.id, role: user.role, agencyId: user.agencyId ?? null });
}

// One status change at a time; returns a starter and the reason dialog.
export function useStatusChange(onChanged: (updated: Case) => void | Promise<void>) {
  const [pending, setPending] = useState<{ c: StatusCase; to: CaseStatus } | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (c: StatusCase, to: CaseStatus, why?: string) => {
    setBusy(true);
    setError(null);
    const result = await caseApi.changeStatus(c.id, to, why);
    setBusy(false);
    if (!result.ok) {
      // Inside the dialog the error stays visible; otherwise a toast.
      if (why !== undefined) setError(result.error);
      else toast.error(`Could not change ${c.caseNumber}`, { description: result.error });
      return;
    }
    toast.success(`${c.caseNumber} is now ${STATUS_META[result.data.case.status].label}`);
    setPending(null);
    setReason("");
    await onChanged(result.data.case);
  };

  const start = (c: StatusCase, transition: AllowedTransition) => {
    if (transition.reasonRequired) {
      setReason("");
      setError(null);
      setPending({ c, to: transition.to });
    } else {
      void submit(c, transition.to);
    }
  };

  const dialog = (
    <Dialog open={pending !== null} onOpenChange={(open) => !open && !busy && setPending(null)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {pending ? `${TRANSITION_LABELS[pending.to]}: ${pending.c.caseNumber}` : ""}
          </DialogTitle>
          <DialogDescription>
            This step needs a reason. It is kept in the case&apos;s audit trail.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="status-reason">
            Reason <span className="text-danger">*</span>
          </Label>
          <Textarea
            id="status-reason"
            rows={3}
            value={reason}
            placeholder={pending ? REASON_HINTS[pending.to] : ""}
            onChange={(e) => setReason(e.target.value)}
          />
          <FormError message={error} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setPending(null)} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant={pending && DESTRUCTIVE.includes(pending.to) ? "destructive" : "default"}
            disabled={busy || reason.trim() === ""}
            onClick={() => pending && submit(pending.c, pending.to, reason.trim())}
          >
            {busy ? "Saving…" : pending ? TRANSITION_LABELS[pending.to] : ""}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  return { start, dialog, busy };
}

// Buttons for every allowed next status (case detail header, side panel).
export function StatusActionButtons({
  c,
  onChanged,
  size = "sm",
}: {
  c: StatusCase;
  onChanged: (updated: Case) => void | Promise<void>;
  size?: "sm" | "default";
}) {
  const transitions = useAllowedTransitions(c);
  const { start, dialog, busy } = useStatusChange(onChanged);
  if (transitions.length === 0) return dialog;
  // One primary button: the first forward step. Risky steps are danger-outline.
  const primary = transitions.find((t) => !DESTRUCTIVE.includes(t.to) && t.to !== "closed")?.to;
  return (
    <>
      <div className="grid grid-cols-2 gap-2.5 sm:flex sm:flex-wrap">
        {transitions.map((t) => (
          <Button
            key={t.to}
            size={size}
            className="max-sm:h-auto max-sm:min-h-11 max-sm:px-2 max-sm:whitespace-normal"
            disabled={busy}
            variant={DESTRUCTIVE.includes(t.to) ? "destructive" : t.to === primary ? "default" : "outline"}
            onClick={() => start(c, t)}
          >
            {TRANSITION_LABELS[t.to]}
          </Button>
        ))}
      </div>
      {dialog}
    </>
  );
}

// Compact status control for table rows: the current status plus the
// allowed next ones; a plain badge-like label when there are none.
export function StatusSelect({
  c,
  onChanged,
}: {
  c: StatusCase;
  onChanged: (updated: Case) => void | Promise<void>;
}) {
  const transitions = useAllowedTransitions(c);
  const { start, dialog, busy } = useStatusChange(onChanged);
  const meta = STATUS_META[c.status];

  if (transitions.length === 0) {
    return (
      <span className={`inline-flex items-center rounded-sm border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${meta.className}`}>
        {meta.label}
      </span>
    );
  }
  return (
    <>
      <Select
        value={c.status}
        disabled={busy}
        onValueChange={(value) => {
          const t = transitions.find((x) => x.to === value);
          if (t) start(c, t);
        }}
      >
        <SelectTrigger
          size="sm"
          aria-label={`Status of ${c.caseNumber}: ${meta.label}. Change status`}
          className={`h-8 min-w-[132px] gap-1.5 rounded-sm px-2 text-xs font-medium data-[size=sm]:h-8 ${meta.className}`}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={c.status} disabled>
            <span className="text-[13px]">{meta.label} (current)</span>
          </SelectItem>
          {transitions.map((t) => (
            <SelectItem key={t.to} value={t.to}>
              <span className={`text-[13px] ${DESTRUCTIVE.includes(t.to) ? "text-danger-fg" : ""}`}>{TRANSITION_LABELS[t.to]}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {dialog}
    </>
  );
}
