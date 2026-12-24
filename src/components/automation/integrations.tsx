"use client";

// Automation page, Integrations tab (admin): the ingestion API keys and the
// "Reset demo data" action. docs/PLAN.md, Phase 8.
import { useCallback, useEffect, useState } from "react";
import { Check, Copy, KeyRound, Plus, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { formatDateTime } from "@/components/cases/case-display";
import { Panel } from "@/components/shared/page";
import { Tag } from "@/components/shared/status";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { governanceApi, type ApiKeyDto } from "@/lib/data/governance-api";

const INGEST_PATH = "/api/v1/ingest/cases";

function NewKeyDialog({ open, onOpenChange, onCreated }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: () => void;
}) {
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (open) {
      setName("");
      setError(null);
      setKey(null);
      setCopied(false);
    }
  }, [open]);

  const create = async () => {
    setSaving(true);
    const result = await governanceApi.createApiKey(name.trim());
    setSaving(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setKey(result.data.key);
    onCreated();
  };

  const copy = async () => {
    if (!key) return;
    try {
      await navigator.clipboard.writeText(key);
      setCopied(true);
    } catch {
      toast.error("Copy failed. Select the key and copy it by hand.");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{key ? "Copy your API key" : "New API key"}</DialogTitle>
          <DialogDescription>
            {key
              ? "This is the only time the key is shown. Store it in the sending system's secrets; only its hash is kept here."
              : "A key lets an enterprise system push overdue accounts to the ingestion API. It acts for you in the audit log."}
          </DialogDescription>
        </DialogHeader>

        {key ? (
          <div className="space-y-2">
            <Label htmlFor="api-key-value">API key</Label>
            <div className="flex gap-2">
              <Input id="api-key-value" readOnly value={key} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
              <Button variant="outline" onClick={copy} aria-label="Copy API key">
                {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />} {copied ? "Copied" : "Copy"}
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-1.5">
            <Label htmlFor="api-key-name">Name</Label>
            <Input
              id="api-key-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={100}
              placeholder="e.g. Billing system (SAP)"
              onKeyDown={(e) => e.key === "Enter" && name.trim() && !saving && create()}
            />
            {error && <p className="text-sm text-danger-fg">{error}</p>}
          </div>
        )}

        <DialogFooter>
          {key ? (
            <Button onClick={() => onOpenChange(false)}>Done</Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
              <Button onClick={create} disabled={!name.trim() || saving}>{saving ? "Creating…" : "Create key"}</Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ApiKeysPanel() {
  const [keys, setKeys] = useState<ApiKeyDto[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<ApiKeyDto | null>(null);

  const load = useCallback(async () => {
    const result = await governanceApi.apiKeys();
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(null);
    setLoaded(true);
    setKeys(result.data.apiKeys);
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const revoke = async () => {
    if (!revoking) return;
    const result = await governanceApi.revokeApiKey(revoking.id);
    setRevoking(null);
    if (!result.ok) toast.error("The key was not revoked", { description: result.error });
    else toast.success("API key revoked");
    load();
  };

  return (
    <Panel
      title="API keys"
      description={`For POST ${INGEST_PATH}: send Authorization: Bearer <key>. See the README for the request format.`}
      action={
        <Button variant="outline" onClick={() => setCreating(true)}>
          <Plus aria-hidden="true" /> New key
        </Button>
      }
      divided
    >
      {error ? (
        <div className="p-5">
          <ErrorState message={`API keys could not be loaded. ${error}`} onRetry={() => void load()} />
        </div>
      ) : !loaded ? (
        <LoadingState rows={2} rowClassName="h-14" className="p-5" label="Loading API keys" />
      ) : keys.length === 0 ? (
        <div className="p-5">
          <EmptyState>No API keys yet. Create one with New key.</EmptyState>
        </div>
      ) : (
        <ul className="divide-y divide-divider">
          {keys.map((k) => (
            <li key={k.id} className="flex flex-wrap items-center gap-4 px-5 py-3.5">
              <KeyRound className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate font-medium text-ink" title={k.name}>{k.name}</span>
                  <code className="font-mono text-xs text-muted-foreground">{k.prefix}…</code>
                  {k.revokedAt ? <Tag tone="neutral">Revoked</Tag> : <Tag tone="success">Active</Tag>}
                </div>
                <p className="truncate text-xs text-muted-foreground">
                  Created {formatDateTime(k.createdAt)}{k.createdBy ? ` by ${k.createdBy.name}` : ""} ·{" "}
                  {k.revokedAt
                    ? `revoked ${formatDateTime(k.revokedAt)}`
                    : k.lastUsedAt
                      ? `last used ${formatDateTime(k.lastUsedAt)}`
                      : "never used"}
                </p>
              </div>
              {!k.revokedAt && (
                <Button variant="ghost" onClick={() => setRevoking(k)} aria-label={`Revoke API key ${k.name}`}>
                  Revoke
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      <NewKeyDialog open={creating} onOpenChange={setCreating} onCreated={load} />

      <AlertDialog open={!!revoking} onOpenChange={(open) => !open && setRevoking(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke “{revoking?.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              Requests with this key are refused from now on. This cannot be undone; the revocation is recorded in the audit log.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className={buttonVariants({ variant: "destructive" })} onClick={revoke}>Revoke</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Panel>
  );
}

function DemoDataPanel() {
  const [confirming, setConfirming] = useState(false);
  const [resetting, setResetting] = useState(false);

  const reset = async () => {
    setConfirming(false);
    setResetting(true);
    const result = await governanceApi.resetDemoData();
    if (!result.ok) {
      setResetting(false);
      toast.error("The demo data was not reset", { description: result.error });
      return;
    }
    toast.success("Demo data reset", {
      description: `${result.data.result.casesDeleted} case(s) replaced by the seeded data in ${result.data.result.seconds}s.`,
    });
    // Every page's data changed: start again from the dashboard.
    window.setTimeout(() => window.location.assign("/"), 1200);
  };

  return (
    <Panel title="Demo data" description="Restore the demo enterprise to its seeded state.">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="max-w-prose text-sm text-muted-foreground">
          Replaces every case, customer, import, notification and audit row with the seeded demo data, restores the SLA
          policies, default rules and agencies, and resets the demo passwords. Active API keys are kept. Takes about half a minute.
        </p>
        <Button variant="outline" onClick={() => setConfirming(true)} disabled={resetting}>
          <RotateCcw aria-hidden="true" className={resetting ? "animate-spin [animation-direction:reverse]" : undefined} />
          {resetting ? "Resetting…" : "Reset demo data"}
        </Button>
      </div>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reset the demo data?</AlertDialogTitle>
            <AlertDialogDescription>
              All changes made in the app since the last reset are lost, and every other demo user is signed out. The reset
              itself is recorded in the new audit log.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className={buttonVariants({ variant: "destructive" })} onClick={reset}>Reset demo data</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Panel>
  );
}

export function IntegrationsTab() {
  return (
    <div className="flex flex-col gap-[22px]">
      <ApiKeysPanel />
      <DemoDataPanel />
    </div>
  );
}
