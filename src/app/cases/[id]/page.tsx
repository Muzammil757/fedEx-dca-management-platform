"use client";

// Case detail: header with the amounts, status and the actions the user's
// role allows; the engine's recovery outlook and, for the enterprise, why
// the case went to its agency; tabs for the timeline, notes, contact
// attempts and payments.
// Every action is offered only when the shared workflow rules allow it
// (src/lib/workflow/case-workflow.ts); the server enforces the same rules.
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, Lock } from "lucide-react";
import { toast } from "sonner";
import { DashboardLayout } from "@/components/DashboardLayout";
import { AssignAgentControl } from "@/components/cases/assign-agent";
import {
  AllocationDialog,
  PriorityBadge,
  ProbabilityCard,
  WhyThisDcaPanel,
} from "@/components/cases/engine-panels";
import {
  FormError,
  ListState,
  StatusBadge,
  formatDate,
  formatDateTime,
  formatMoney,
  humanize,
  outstandingOf,
} from "@/components/cases/case-display";
import { StatusActionButtons } from "@/components/cases/status-actions";
import { CaseId } from "@/components/shared/page";
import { Bar, SlaStatus, Tag } from "@/components/shared/status";
import { ErrorState } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/lib/auth/auth-context";
import { caseApi, type ApiResult, type CaseDetail } from "@/lib/data/case-api";
import { useAppData } from "@/lib/data/app-data-context";
import type {
  CaseNote,
  ContactAttempt,
  PaymentRecord,
  TimelineItem,
} from "@/lib/data/types";
import {
  canAllocate,
  canLogContact,
  canRecordPayment,
  canWritePrivateNote,
  type WorkflowActor,
} from "@/lib/workflow/case-workflow";
import { formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";

// Loads one list for a tab; reloads when `version` changes.
function useList<T>(load: () => Promise<ApiResult<T>>, version: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const run = useCallback(async () => {
    setLoading(true);
    setError(null);
    const result = await load();
    if (result.ok) setData(result.data);
    else setError(result.error);
    setLoading(false);
    // load is recreated each render; version decides when to reload
  }, [version]);

  useEffect(() => {
    void run();
  }, [run]);

  return { data, error, loading: loading && data === null, reload: run };
}

export default function CaseDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const { refresh } = useAppData();
  const [detail, setDetail] = useState<CaseDetail | null>(null);
  const [loadError, setLoadError] = useState<{ status: number; message: string } | null>(null);
  const [version, setVersion] = useState(0);
  const [allocating, setAllocating] = useState(false);

  const loadCase = useCallback(async () => {
    const result = await caseApi.get(id);
    if (result.ok) {
      setDetail(result.data.case);
      setLoadError(null);
    } else {
      setLoadError({ status: result.status, message: result.error });
    }
  }, [id]);

  useEffect(() => {
    void loadCase();
  }, [loadCase]);

  // After any change: reload the case and the tabs, and the shared data
  // behind the other pages (counts, lists).
  const onChanged = useCallback(async () => {
    await loadCase();
    setVersion((v) => v + 1);
    void refresh();
  }, [loadCase, refresh]);

  const actor: WorkflowActor | null = user
    ? { id: user.id, role: user.role, agencyId: user.agencyId ?? null }
    : null;

  if (loadError) {
    return (
      <DashboardLayout>
        <div className="mx-auto flex max-w-xl flex-col items-center gap-4 py-16 text-center">
          <h1 className="font-serif text-[28px] font-normal">{loadError.status === 404 ? "Case not found" : "Could not load the case"}</h1>
          {loadError.status === 404 ? (
            <p className="text-[15px] text-muted-foreground">It does not exist or is not assigned to you.</p>
          ) : (
            <ErrorState message={loadError.message} onRetry={() => void loadCase()} className="w-full text-left" />
          )}
          <Button variant="outline" asChild>
            <Link href="/cases" className="text-ink hover:text-ink">
              <ArrowLeft aria-hidden="true" /> Back to cases
            </Link>
          </Button>
        </div>
      </DashboardLayout>
    );
  }

  if (!detail || !actor) {
    return (
      <DashboardLayout>
        <div className="flex flex-col gap-[18px]" aria-busy="true">
          <span className="sr-only">Loading the case</span>
          <div className="h-[340px] animate-pulse rounded-lg bg-divider" />
          <div className="flex flex-wrap gap-[18px]">
            <div className="h-[320px] flex-[3_1_520px] animate-pulse rounded-lg bg-divider" />
            <div className="h-[320px] flex-[2_1_340px] animate-pulse rounded-lg bg-divider" />
          </div>
        </div>
      </DashboardLayout>
    );
  }

  const outstanding = outstandingOf(detail);
  const overdue = Number(detail.overdueAmount);
  const paidPct = overdue > 0 ? Math.min(100, (Number(detail.paidAmount) / overdue) * 100) : 0;
  const sla = detail.slaStatus?.toLowerCase().replace("_", "-") ?? null;

  return (
    <DashboardLayout>
      <div className="flex flex-col gap-[18px]">
        <Link href="/cases" className="inline-flex min-h-11 items-center gap-1 self-start text-sm text-muted-foreground hover:text-ink">
          <ArrowLeft className="size-4" aria-hidden="true" /> All cases
        </Link>

        <section className="rounded-lg border border-border bg-panel p-5 sm:p-6">
          <div className="flex flex-wrap justify-between gap-6">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <CaseId className="text-sm">{detail.caseNumber}</CaseId>
                <StatusBadge status={detail.status} />
                <PriorityBadge priority={detail.priority} score={detail.priorityScore} />
                {sla && <SlaStatus status={sla}>SLA {sla.replace("-", " ")}</SlaStatus>}
                {detail.isPaused && <Tag tone="neutral">Paused</Tag>}
              </div>
              <h1 className="mt-2.5 mb-1 font-serif text-[28px] leading-tight font-normal sm:text-[34px]">{detail.customer.name}</h1>
              <p className="flex flex-wrap gap-x-1.5 text-sm text-muted-foreground">
                {detail.customer.email && (
                  <a href={`mailto:${detail.customer.email}?subject=Case ${detail.caseNumber}`} className="text-muted-foreground hover:text-ink">
                    {detail.customer.email}
                  </a>
                )}
                {detail.customer.email && detail.customer.phone && <span aria-hidden="true">·</span>}
                {detail.customer.phone && (
                  <a href={`tel:${detail.customer.phone}`} className="text-muted-foreground hover:text-ink">
                    {detail.customer.phone}
                  </a>
                )}
              </p>
            </div>
            <dl className="grid grid-cols-[auto_auto] content-start gap-x-5 gap-y-1.5 text-sm">
              <dt className="text-muted-foreground">Agency</dt>
              <dd>{detail.dcaAgency?.agencyName ?? "Unassigned"}</dd>
              <dt className="text-muted-foreground">Agent</dt>
              <dd>{detail.assignedAgent?.name ?? "—"}</dd>
              <dt className="text-muted-foreground">Due date</dt>
              <dd>
                {formatDate(detail.dueDate)}
                {detail.agingDays > 0 && ` · ${detail.agingDays} days overdue`}
              </dd>
              <dt className="text-muted-foreground">Last contact</dt>
              <dd>{formatDateTime(detail.lastContact)}</dd>
            </dl>
          </div>

          {/* Amounts */}
          <div className="mt-[22px] mb-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))] sm:gap-3.5">
            <Amount label="Overdue" value={formatMoney(detail.overdueAmount)} />
            <Amount label="Paid" value={formatMoney(detail.paidAmount)} tone={Number(detail.paidAmount) > 0 ? "text-success" : undefined} />
            <Amount label="Outstanding" value={formatMoney(outstanding)} />
          </div>
          <Bar percent={paidPct} colorClass="bg-success" label={`${formatPercent(paidPct)} paid`} />
          <p className="mt-2 mb-[18px] text-[13px] text-muted-foreground">{formatPercent(paidPct)} of the overdue amount paid</p>

          {/* Actions the role may take */}
          <div className="flex flex-wrap items-start gap-x-6 gap-y-4">
            <div className="flex min-w-0 flex-[2_1_320px] flex-col gap-2.5">
              <StatusActionButtons
                c={detail}
                onChanged={onChanged}
                size="default"
                extra={
                  canAllocate(detail, actor) && (
                    <Button variant="outline" onClick={() => setAllocating(true)}>
                      {detail.status === "unassigned" ? "Allocate" : "Re-allocate"}
                    </Button>
                  )
                }
              />
              <NoActionsHint detail={detail} actor={actor} />
            </div>
            <div className="min-w-0 flex-[1_1_260px]">
              <AssignAgentControl c={detail} onChanged={onChanged} />
            </div>
          </div>
        </section>

        {canAllocate(detail, actor) && (
          <AllocationDialog c={detail} open={allocating} onOpenChange={setAllocating} onDone={onChanged} />
        )}

        <div className="flex flex-wrap gap-[18px]">
          <section className="min-w-0 flex-[3_1_520px] rounded-lg border border-border bg-panel">
            <Tabs defaultValue="timeline" className="gap-0">
              <TabsList variant="underline" aria-label="Case activity" className="px-5">
                <TabsTrigger value="timeline">Timeline</TabsTrigger>
                <TabsTrigger value="notes">Notes</TabsTrigger>
                <TabsTrigger value="contacts">
                  Contacts <span className="text-muted-foreground tabular-nums">{detail.contactAttempts}</span>
                </TabsTrigger>
                <TabsTrigger value="payments">Payments</TabsTrigger>
              </TabsList>
              <TabsContent value="timeline">
                <TimelineTab caseId={detail.id} version={version} />
              </TabsContent>
              <TabsContent value="notes">
                <NotesTab caseId={detail.id} version={version} actor={actor} onChanged={onChanged} />
              </TabsContent>
              <TabsContent value="contacts">
                <ContactsTab detail={detail} version={version} actor={actor} onChanged={onChanged} />
              </TabsContent>
              <TabsContent value="payments">
                <PaymentsTab detail={detail} version={version} actor={actor} outstanding={outstanding} onChanged={onChanged} />
              </TabsContent>
            </Tabs>
          </section>

          <div className="flex min-w-0 flex-[2_1_340px] flex-col gap-[18px] [&>section:last-child]:flex-1">
            <ProbabilityCard caseId={detail.id} version={version} />
            {actor.role === "enterprise_admin" && <WhyThisDcaPanel caseId={detail.id} version={version} />}
          </div>
        </div>
      </div>
    </DashboardLayout>
  );
}

function Amount({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="min-w-0 rounded-[10px] bg-canvas px-3 py-2.5 sm:px-4 sm:py-3.5">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn("font-serif text-[26px] break-words tabular-nums max-sm:text-lg", tone)}>{value}</p>
    </div>
  );
}

function NoActionsHint({ detail, actor }: { detail: CaseDetail; actor: WorkflowActor }) {
  if (detail.status === "closed") {
    return <p className="text-[13px] text-muted-foreground">Closed and archived; no further changes.</p>;
  }
  if (actor.role !== "enterprise_admin" && ["resolved", "written_off"].includes(detail.status)) {
    return <p className="text-[13px] text-muted-foreground">Only the enterprise can reopen or close this case.</p>;
  }
  return null;
}

// Body of one activity tab.
function TabBody({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-col gap-4 px-5 pt-3 pb-5">{children}</div>;
}

// ============================================
// TIMELINE
// ============================================
const KIND_STYLES: Record<TimelineItem["kind"], string> = {
  event: "bg-sidebar-active",
  note: "bg-gold",
  contact: "bg-neutral",
  payment: "bg-success",
};

function TimelineTab({ caseId, version }: { caseId: string; version: number }) {
  const { data, error, loading, reload } = useList(() => caseApi.timeline(caseId), version);
  const items = data?.items ?? [];
  return (
    <TabBody>
      <ListState loading={loading} error={error} empty={items.length === 0} emptyText="Nothing has happened on this case yet." onRetry={reload}>
        <ol>
          {items.map((item) => (
            <li key={`${item.kind}-${item.id}`} className="flex gap-3.5 border-b border-[#F1ECE1] py-3 last:border-b-0">
              <span aria-hidden="true" className={`mt-[5px] size-2.5 shrink-0 rounded-full ${KIND_STYLES[item.kind]}`} />
              <div className="min-w-0 flex-1">
                <p className="text-sm">
                  {item.kind === "event" ? item.summary : <TimelineText item={item} />}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {formatDateTime(item.at)}
                  {item.actor ? ` · ${item.actor.name}` : ""}
                  {item.kind === "note" && item.details?.isPrivate ? " · private" : ""}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </ListState>
    </TabBody>
  );
}

function TimelineText({ item }: { item: TimelineItem }) {
  if (item.kind === "payment") return <>Payment of {formatMoney(String(item.details?.amount ?? 0))}{item.details?.method ? ` (${humanize(String(item.details.method))})` : ""}</>;
  if (item.kind === "contact") return <>Contact by {humanize(item.summary)}</>;
  return <span className="whitespace-pre-wrap">Note: {item.summary}</span>;
}

// ============================================
// NOTES
// ============================================
function NotesTab({
  caseId,
  version,
  actor,
  onChanged,
}: {
  caseId: string;
  version: number;
  actor: WorkflowActor;
  onChanged: () => Promise<void>;
}) {
  const { data, error, loading, reload } = useList(() => caseApi.notes(caseId), version);
  const notes: CaseNote[] = data?.notes ?? [];
  const [content, setContent] = useState("");
  const [isPrivate, setIsPrivate] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    const result = await caseApi.addNote(caseId, { content: content.trim(), isPrivate });
    setBusy(false);
    if (!result.ok) {
      setFormError(result.error);
      return;
    }
    setContent("");
    setIsPrivate(false);
    toast.success("Note added");
    await onChanged();
  };

  return (
    <TabBody>
      <form onSubmit={submit} className="flex flex-col gap-2">
        <Label htmlFor="note">Add a note</Label>
        <Textarea id="note" rows={3} value={content} onChange={(e) => setContent(e.target.value)} placeholder="What happened, what was agreed, what comes next..." />
        <div className="flex items-center justify-between gap-3">
          {canWritePrivateNote(actor) ? (
            <label className="flex min-h-11 items-center gap-2 text-[13px] text-muted-foreground">
              <Checkbox checked={isPrivate} onCheckedChange={(v) => setIsPrivate(v === true)} />
              Private (enterprise only)
            </label>
          ) : (
            <span />
          )}
          <Button type="submit" disabled={busy || content.trim() === ""}>
            {busy ? "Saving…" : "Add note"}
          </Button>
        </div>
        <FormError message={formError} />
      </form>
      <ListState loading={loading} error={error} empty={notes.length === 0} emptyText="No notes yet." onRetry={reload}>
        <ul className="flex flex-col gap-2.5">
          {notes.map((n) => (
            <li key={n.id} className="rounded-[10px] bg-canvas p-3.5">
              <p className="text-sm whitespace-pre-wrap">{n.content}</p>
              <p className="mt-2 flex items-center gap-1 text-xs text-muted-foreground">
                {n.isPrivate && <Lock className="size-3" aria-label="Private" />}
                {n.author?.name ?? "Unknown"} · {formatDateTime(n.createdAt)}
                {n.noteType !== "general" ? ` · ${humanize(n.noteType)}` : ""}
              </p>
            </li>
          ))}
        </ul>
      </ListState>
    </TabBody>
  );
}

// ============================================
// CONTACTS
// ============================================
const CHANNELS: ContactAttempt["channel"][] = ["call", "email", "visit"];
const OUTCOMES: ContactAttempt["outcome"][] = ["reached", "promise_to_pay", "no_answer", "refused", "dispute", "wrong_contact"];

function ContactsTab({
  detail,
  version,
  actor,
  onChanged,
}: {
  detail: CaseDetail;
  version: number;
  actor: WorkflowActor;
  onChanged: () => Promise<void>;
}) {
  const { data, error, loading, reload } = useList(() => caseApi.contacts(detail.id), version);
  const contacts = data?.contacts ?? [];
  const [channel, setChannel] = useState<ContactAttempt["channel"]>("call");
  const [outcome, setOutcome] = useState<ContactAttempt["outcome"]>("reached");
  const [notes, setNotes] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const allowed = canLogContact(detail, actor);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    const result = await caseApi.logContact(detail.id, { channel, outcome, notes: notes.trim() || undefined });
    setBusy(false);
    if (!result.ok) {
      setFormError(result.error);
      return;
    }
    setNotes("");
    toast.success(
      result.data.caseStatus === "contacted" && detail.status === "allocated"
        ? "Contact logged; the case is now Contacted"
        : "Contact logged"
    );
    await onChanged();
  };

  return (
    <TabBody>
      {allowed && (
        <form onSubmit={submit} className="grid gap-3 rounded-[10px] bg-canvas p-3.5 md:grid-cols-[140px_180px_1fr_auto] md:items-end">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="contact-channel">Channel</Label>
            <Select value={channel} onValueChange={(v) => setChannel(v as ContactAttempt["channel"])}>
              <SelectTrigger id="contact-channel" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {CHANNELS.map((c) => <SelectItem key={c} value={c}>{humanize(c)}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="contact-outcome">Outcome</Label>
            <Select value={outcome} onValueChange={(v) => setOutcome(v as ContactAttempt["outcome"])}>
              <SelectTrigger id="contact-outcome" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {OUTCOMES.map((o) => <SelectItem key={o} value={o}>{humanize(o)}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="contact-notes">Notes</Label>
            <Input id="contact-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" />
          </div>
          <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Log contact"}</Button>
          <div className="md:col-span-4"><FormError message={formError} /></div>
        </form>
      )}
      <ListState loading={loading} error={error} empty={contacts.length === 0} emptyText="No contact attempts logged yet." onRetry={reload}>
        <ul className="divide-y divide-divider">
          {contacts.map((c) => (
            <li key={c.id} className="flex items-start justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="text-sm first-letter:uppercase">{humanize(c.channel)} · {humanize(c.outcome)}</p>
                {c.notes && <p className="text-[13px] text-muted-foreground">{c.notes}</p>}
              </div>
              <p className="shrink-0 text-right text-xs text-muted-foreground">
                {formatDateTime(c.attemptedAt)}
                <br />
                {c.agent?.name ?? "Unknown"}
              </p>
            </li>
          ))}
        </ul>
      </ListState>
    </TabBody>
  );
}

// ============================================
// PAYMENTS
// ============================================
const METHODS = ["upi", "bank_transfer", "cash", "cheque", "card", "other"];

function PaymentsTab({
  detail,
  version,
  actor,
  outstanding,
  onChanged,
}: {
  detail: CaseDetail;
  version: number;
  actor: WorkflowActor;
  outstanding: number;
  onChanged: () => Promise<void>;
}) {
  const { data, error, loading, reload } = useList(() => caseApi.payments(detail.id), version);
  const payments: PaymentRecord[] = data?.payments ?? [];
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("upi");
  const [reference, setReference] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const allowed = canRecordPayment(detail, actor) && outstanding > 0;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    const result = await caseApi.recordPayment(detail.id, {
      amount: amount.trim(),
      paymentMethod: method,
      referenceNumber: reference.trim() || undefined,
    });
    setBusy(false);
    if (!result.ok) {
      setFormError(result.error);
      return;
    }
    setAmount("");
    setReference("");
    toast.success(
      result.data.case.status === "resolved"
        ? "Payment recorded; the case is fully paid and resolved"
        : `Payment of ${formatMoney(result.data.payment.amount)} recorded`
    );
    await onChanged();
  };

  return (
    <TabBody>
      {allowed && (
        <form onSubmit={submit} className="grid gap-3 rounded-[10px] bg-canvas p-3.5 md:grid-cols-[160px_160px_1fr_auto] md:items-end">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="pay-amount">Amount (₹)</Label>
            <Input id="pay-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={outstanding.toFixed(2)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="pay-method">Method</Label>
            <Select value={method} onValueChange={setMethod}>
              <SelectTrigger id="pay-method" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {METHODS.map((m) => <SelectItem key={m} value={m}>{humanize(m)}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="pay-ref">Reference</Label>
            <Input id="pay-ref" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Optional" />
          </div>
          <Button type="submit" disabled={busy || amount.trim() === ""}>{busy ? "Saving…" : "Record payment"}</Button>
          <p className="text-xs text-muted-foreground md:col-span-4">
            Outstanding: {formatMoney(outstanding)}. Paying the full amount resolves the case.
          </p>
          <div className="md:col-span-4"><FormError message={formError} /></div>
        </form>
      )}
      <ListState loading={loading} error={error} empty={payments.length === 0} emptyText="No payments recorded yet." onRetry={reload}>
        <ul className="divide-y divide-divider">
          {payments.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 py-3">
              <div>
                <p className="font-serif text-lg text-success tabular-nums">{formatMoney(p.amount)}</p>
                <p className="text-[13px] text-muted-foreground">
                  {p.paymentMethod ? humanize(p.paymentMethod) : "—"}
                  {p.referenceNumber ? ` · ref ${p.referenceNumber}` : ""}
                </p>
              </div>
              <p className="text-right text-xs text-muted-foreground">
                {formatDateTime(p.paymentDate)}
                <br />
                {p.recordedBy?.name ?? "Unknown"}
              </p>
            </li>
          ))}
        </ul>
      </ListState>
    </TabBody>
  );
}
