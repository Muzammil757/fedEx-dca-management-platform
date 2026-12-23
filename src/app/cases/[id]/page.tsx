"use client";

// Case detail: header with the amounts, status and the actions the user's
// role allows; the engine's recovery outlook and, for the enterprise, why
// the case went to its agency; tabs for the timeline, notes, contact
// attempts and payments.
// Every action is offered only when the shared workflow rules allow it
// (src/lib/workflow/case-workflow.ts); the server enforces the same rules.
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowLeft,
  Banknote,
  CalendarClock,
  History,
  Lock,
  Mail,
  MessageSquare,
  Phone,
  PhoneCall,
  User,
  UserPlus,
} from "lucide-react";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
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
        <div className="mx-auto max-w-xl space-y-4 py-16 text-center">
          <h1 className="text-xl font-bold">{loadError.status === 404 ? "Case not found" : "Could not load the case"}</h1>
          <p className="text-sm text-muted-foreground">
            {loadError.status === 404
              ? "It does not exist or is not assigned to you."
              : loadError.message}
          </p>
          <div className="flex justify-center gap-2">
            <Button variant="outline" asChild>
              <Link href="/cases">
                <ArrowLeft className="mr-1 h-4 w-4" /> Back to cases
              </Link>
            </Button>
            {loadError.status !== 404 && <Button onClick={() => void loadCase()}>Retry</Button>}
          </div>
        </div>
      </DashboardLayout>
    );
  }

  if (!detail || !actor) {
    return (
      <DashboardLayout>
        <div className="space-y-4">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-48 w-full" />
          <Skeleton className="h-72 w-full" />
        </div>
      </DashboardLayout>
    );
  }

  const outstanding = outstandingOf(detail);
  const overdue = Number(detail.overdueAmount);
  const paidPct = overdue > 0 ? Math.min(100, (Number(detail.paidAmount) / overdue) * 100) : 0;

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <Link href="/cases" className="inline-flex items-center text-sm font-medium text-muted-foreground hover:text-primary">
          <ArrowLeft className="mr-1 h-4 w-4" /> All cases
        </Link>

        <Card className="border-border bg-white shadow-sm">
          <CardContent className="space-y-6 p-6">
            {/* Title row */}
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="font-mono text-xl font-bold text-primary">{detail.caseNumber}</h1>
                  <StatusBadge status={detail.status} />
                  <PriorityBadge priority={detail.priority} score={detail.priorityScore} className="text-[10px]" />
                  {detail.isPaused && <Badge variant="outline">Paused</Badge>}
                </div>
                <p className="text-lg font-semibold text-foreground">{detail.customer.name}</p>
                <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
                  {detail.customer.phone && (
                    <a href={`tel:${detail.customer.phone}`} className="inline-flex items-center gap-1 hover:text-primary">
                      <Phone className="h-3 w-3" /> {detail.customer.phone}
                    </a>
                  )}
                  {detail.customer.email && (
                    <a href={`mailto:${detail.customer.email}?subject=Case ${detail.caseNumber}`} className="inline-flex items-center gap-1 hover:text-primary">
                      <Mail className="h-3 w-3" /> {detail.customer.email}
                    </a>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs">
                <span className="text-muted-foreground">Agency</span>
                <span className="font-semibold">{detail.dcaAgency?.agencyName ?? "Unassigned"}</span>
                <span className="text-muted-foreground">Agent</span>
                <span className="font-semibold">{detail.assignedAgent?.name ?? "—"}</span>
                <span className="text-muted-foreground">Due date</span>
                <span className="font-semibold">{formatDate(detail.dueDate)}</span>
                <span className="text-muted-foreground">Last contact</span>
                <span className="font-semibold">{formatDateTime(detail.lastContact)}</span>
              </div>
            </div>

            {/* Amounts */}
            <div className="space-y-2">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Amount label="Overdue" value={formatMoney(detail.overdueAmount)} tone="text-rose-600" />
                <Amount label="Paid" value={formatMoney(detail.paidAmount)} tone="text-emerald-600" />
                <Amount label="Outstanding" value={formatMoney(outstanding)} tone="text-foreground" />
              </div>
              <Progress value={paidPct} className="h-2" aria-label={`${formatPercent(paidPct)} paid`} />
              <p className="text-[11px] text-muted-foreground">{formatPercent(paidPct)} of the overdue amount paid</p>
            </div>

            {/* Actions the role may take */}
            <div className="grid gap-4 border-t border-border pt-4 md:grid-cols-2">
              <div className="space-y-2">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Actions</p>
                <StatusActionButtons c={detail} onChanged={onChanged} />
                {canAllocate(detail, actor) && (
                  <Button size="sm" className="h-8 text-xs" onClick={() => setAllocating(true)}>
                    <UserPlus className="mr-1 h-3.5 w-3.5" />
                    {detail.status === "unassigned" ? "Allocate" : "Re-allocate"}
                  </Button>
                )}
                <NoActionsHint detail={detail} actor={actor} />
              </div>
              <AssignAgentControl c={detail} onChanged={onChanged} />
            </div>
          </CardContent>
        </Card>

        <ProbabilityCard caseId={detail.id} version={version} />
        {actor.role === "enterprise_admin" && <WhyThisDcaPanel caseId={detail.id} version={version} />}
        {canAllocate(detail, actor) && (
          <AllocationDialog c={detail} open={allocating} onOpenChange={setAllocating} onDone={onChanged} />
        )}

        <Tabs defaultValue="timeline" className="space-y-4">
          <TabsList>
            <TabsTrigger value="timeline"><History className="mr-1 h-4 w-4" /> Timeline</TabsTrigger>
            <TabsTrigger value="notes"><MessageSquare className="mr-1 h-4 w-4" /> Notes</TabsTrigger>
            <TabsTrigger value="contacts"><PhoneCall className="mr-1 h-4 w-4" /> Contacts ({detail.contactAttempts})</TabsTrigger>
            <TabsTrigger value="payments"><Banknote className="mr-1 h-4 w-4" /> Payments</TabsTrigger>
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
      </div>
    </DashboardLayout>
  );
}

function Amount({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <div className="rounded-lg border border-border bg-slate-50 p-3">
      <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className={`text-lg font-bold ${tone}`}>{value}</p>
    </div>
  );
}

function NoActionsHint({ detail, actor }: { detail: CaseDetail; actor: WorkflowActor }) {
  if (detail.status === "closed") {
    return <p className="text-xs text-muted-foreground">Closed and archived; no further changes.</p>;
  }
  if (actor.role !== "enterprise_admin" && ["resolved", "written_off"].includes(detail.status)) {
    return <p className="text-xs text-muted-foreground">Only the enterprise can reopen or close this case.</p>;
  }
  return null;
}

function SectionCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card className="border-border bg-white shadow-sm">
      <CardHeader className="border-b border-border pb-3">
        <CardTitle className="text-sm font-bold">{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 p-4">{children}</CardContent>
    </Card>
  );
}

// ============================================
// TIMELINE
// ============================================
const KIND_STYLES: Record<TimelineItem["kind"], string> = {
  event: "bg-primary",
  note: "bg-amber-500",
  contact: "bg-sky-500",
  payment: "bg-emerald-500",
};

function TimelineTab({ caseId, version }: { caseId: string; version: number }) {
  const { data, error, loading, reload } = useList(() => caseApi.timeline(caseId), version);
  const items = data?.items ?? [];
  return (
    <SectionCard title="Timeline">
      <ListState loading={loading} error={error} empty={items.length === 0} emptyText="Nothing has happened on this case yet." onRetry={reload}>
        <ol className="space-y-4">
          {items.map((item) => (
            <li key={`${item.kind}-${item.id}`} className="flex gap-3">
              <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${KIND_STYLES[item.kind]}`} />
              <div className="min-w-0 space-y-0.5">
                <p className="text-sm text-foreground">
                  {item.kind === "event" ? item.summary : <TimelineText item={item} />}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {formatDateTime(item.at)}
                  {item.actor ? ` · ${item.actor.name}` : ""}
                  {item.kind === "note" && item.details?.isPrivate ? " · private" : ""}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </ListState>
    </SectionCard>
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
    <SectionCard title="Notes">
      <form onSubmit={submit} className="space-y-2">
        <Label htmlFor="note">Add a note</Label>
        <Textarea id="note" rows={3} value={content} onChange={(e) => setContent(e.target.value)} placeholder="What happened, what was agreed, what comes next..." />
        <div className="flex items-center justify-between gap-3">
          {canWritePrivateNote(actor) ? (
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <Checkbox checked={isPrivate} onCheckedChange={(v) => setIsPrivate(v === true)} />
              Private (enterprise only)
            </label>
          ) : (
            <span />
          )}
          <Button type="submit" size="sm" disabled={busy || content.trim() === ""}>
            {busy ? "Saving..." : "Add note"}
          </Button>
        </div>
        <FormError message={formError} />
      </form>
      <ListState loading={loading} error={error} empty={notes.length === 0} emptyText="No notes yet." onRetry={reload}>
        <ul className="space-y-3">
          {notes.map((n) => (
            <li key={n.id} className="rounded-lg border border-border bg-slate-50 p-3">
              <p className="whitespace-pre-wrap text-sm text-foreground">{n.content}</p>
              <p className="mt-2 flex items-center gap-1 text-[11px] text-muted-foreground">
                {n.isPrivate && <Lock className="h-3 w-3" />}
                {n.author?.name ?? "Unknown"} · {formatDateTime(n.createdAt)}
                {n.noteType !== "general" ? ` · ${humanize(n.noteType)}` : ""}
              </p>
            </li>
          ))}
        </ul>
      </ListState>
    </SectionCard>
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
    <SectionCard title="Contact attempts">
      {allowed && (
        <form onSubmit={submit} className="grid gap-3 rounded-lg border border-border p-3 md:grid-cols-[140px_180px_1fr_auto] md:items-end">
          <div className="space-y-1">
            <Label>Channel</Label>
            <Select value={channel} onValueChange={(v) => setChannel(v as ContactAttempt["channel"])}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {CHANNELS.map((c) => <SelectItem key={c} value={c}>{humanize(c)}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>Outcome</Label>
            <Select value={outcome} onValueChange={(v) => setOutcome(v as ContactAttempt["outcome"])}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {OUTCOMES.map((o) => <SelectItem key={o} value={o}>{humanize(o)}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="contact-notes">Notes</Label>
            <Input id="contact-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" />
          </div>
          <Button type="submit" disabled={busy}>{busy ? "Saving..." : "Log contact"}</Button>
          <div className="md:col-span-4"><FormError message={formError} /></div>
        </form>
      )}
      <ListState loading={loading} error={error} empty={contacts.length === 0} emptyText="No contact attempts logged yet." onRetry={reload}>
        <ul className="divide-y divide-border">
          {contacts.map((c) => (
            <li key={c.id} className="flex items-start justify-between gap-3 py-3">
              <div className="space-y-0.5">
                <p className="text-sm font-semibold capitalize">{humanize(c.channel)} · {humanize(c.outcome)}</p>
                {c.notes && <p className="text-xs text-muted-foreground">{c.notes}</p>}
              </div>
              <p className="shrink-0 text-right text-[11px] text-muted-foreground">
                <CalendarClock className="mr-1 inline h-3 w-3" />
                {formatDateTime(c.attemptedAt)}
                <br />
                <User className="mr-1 inline h-3 w-3" />
                {c.agent?.name ?? "Unknown"}
              </p>
            </li>
          ))}
        </ul>
      </ListState>
    </SectionCard>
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
    <SectionCard title="Payments">
      {allowed && (
        <form onSubmit={submit} className="grid gap-3 rounded-lg border border-border p-3 md:grid-cols-[160px_160px_1fr_auto] md:items-end">
          <div className="space-y-1">
            <Label htmlFor="pay-amount">Amount (₹)</Label>
            <Input id="pay-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={outstanding.toFixed(2)} />
          </div>
          <div className="space-y-1">
            <Label>Method</Label>
            <Select value={method} onValueChange={setMethod}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {METHODS.map((m) => <SelectItem key={m} value={m}>{humanize(m)}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="pay-ref">Reference</Label>
            <Input id="pay-ref" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Optional" />
          </div>
          <Button type="submit" disabled={busy || amount.trim() === ""}>{busy ? "Saving..." : "Record payment"}</Button>
          <p className="text-[11px] text-muted-foreground md:col-span-4">
            Outstanding: {formatMoney(outstanding)}. Paying the full amount resolves the case.
          </p>
          <div className="md:col-span-4"><FormError message={formError} /></div>
        </form>
      )}
      <ListState loading={loading} error={error} empty={payments.length === 0} emptyText="No payments recorded yet." onRetry={reload}>
        <ul className="divide-y divide-border">
          {payments.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 py-3">
              <div>
                <p className="text-sm font-bold text-emerald-600">{formatMoney(p.amount)}</p>
                <p className="text-xs text-muted-foreground">
                  {p.paymentMethod ? humanize(p.paymentMethod) : "—"}
                  {p.referenceNumber ? ` · ref ${p.referenceNumber}` : ""}
                </p>
              </div>
              <p className="text-right text-[11px] text-muted-foreground">
                {formatDateTime(p.paymentDate)}
                <br />
                {p.recordedBy?.name ?? "Unknown"}
              </p>
            </li>
          ))}
        </ul>
      </ListState>
    </SectionCard>
  );
}
