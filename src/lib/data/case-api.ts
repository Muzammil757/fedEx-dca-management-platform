// Client calls for the case lifecycle endpoints (Phase 3). Every call
// returns { ok, data } or { ok: false, error } with a message ready to show:
// the server's message, plus field details for invalid input.
import type {
  ArchivedCase,
  Case,
  CaseNote,
  ContactAttempt,
  PaymentRecord,
  PersonRef,
  TimelineItem,
} from "@/lib/data/types";
import type { CaseStatus } from "@/lib/workflow/case-workflow";
import type { AgencyScore } from "@/server/engine/allocation";
import type { ProbabilityExplanation } from "@/server/engine/probability";

export type { AgencyScore, ProbabilityExplanation };

export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; code?: string; error: string };

type ErrorBody = {
  error?: string;
  code?: string;
  details?: unknown;
};

function messageFrom(body: ErrorBody | null, status: number): string {
  const base = body?.error ?? `Request failed (error ${status})`;
  const details = body?.details;
  if (Array.isArray(details) && details.length > 0) {
    const parts = details
      .map((d: { path?: string; message?: string }) =>
        d?.message ? (d.path ? `${d.path}: ${d.message}` : d.message) : null
      )
      .filter(Boolean);
    if (parts.length > 0) return `${base}. ${parts.join("; ")}`;
  }
  return base;
}

export async function call<T>(url: string, init?: RequestInit): Promise<ApiResult<T>> {
  let response: Response;
  try {
    response = await fetch(url, { credentials: "include", ...init });
  } catch {
    return { ok: false, status: 0, error: "The server could not be reached. Check your connection and try again." };
  }
  let body: (T & ErrorBody) | null = null;
  try {
    body = await response.json();
  } catch {
    // not JSON
  }
  if (!response.ok) {
    return { ok: false, status: response.status, code: body?.code, error: messageFrom(body, response.status) };
  }
  return { ok: true, data: body as T };
}

export const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

// Case detail as GET /api/cases/:id returns it.
export type CaseDetail = Case & {
  customer: NonNullable<Case["customer"]>;
  dcaAgency: Case["dcaAgency"] | null;
  assignedAgent: PersonRef | null;
};

export type ImportReport = {
  id: string;
  source: "csv" | "api";
  fileName: string | null;
  rowsOk: number;
  rowsFailed: number;
  errors: { line: number; errors: string[] }[];
  createdBy: PersonRef | null;
  createdAt: string;
};

export type AgentOption = { id: string; name: string; email: string };

// GET /api/cases/:id/score: the stored values and, for an open case, how
// they come about.
export type CaseScore = {
  caseId: string;
  caseNumber: string;
  status: CaseStatus;
  recoveryProbability: string | null;
  priorityScore: number | null;
  priority: Case["priority"];
  open: boolean;
  probability: ProbabilityExplanation | null;
  priorityFactors: {
    probability: number;
    outstandingAmount: string;
    ageingDays: number;
    slaStatus: string | null;
    slaAtRisk: boolean;
    urgency: number;
    raw: number;
  } | null;
};

export type AllocationDecision = {
  id: string;
  caseId: string;
  method: "auto" | "override";
  chosenAgencyId: string | null;
  chosenAgencyName: string | null;
  scores: AgencyScore[];
  recoveryProbability: string | null;
  priorityScore: number | null;
  reason: string | null;
  batchId: string | null;
  decidedBy: PersonRef | null;
  createdAt: string;
};

export type AllocationPreview = {
  scores: AgencyScore[];
  recommendedAgencyId: string | null;
  reason: string | null;
};

export type AllocateBody =
  | { mode: "auto" }
  | { mode: "override"; agencyId: string; reason: string }
  | { mode: "unassign"; reason: string };

export type BatchReport = {
  batchId: string | null;
  allocated: { caseId: string; caseNumber: string; agencyId: string; agencyName: string; fit: number }[];
  unallocated: { caseId: string; caseNumber: string; reason: string }[];
  skipped: { caseId: string; reason: string }[];
};

export const caseApi = {
  get: (id: string) => call<{ case: CaseDetail }>(`/api/cases/${id}`),
  timeline: (id: string) => call<{ items: TimelineItem[] }>(`/api/cases/${id}/timeline`),
  notes: (id: string) => call<{ notes: CaseNote[] }>(`/api/cases/${id}/notes`),
  contacts: (id: string) => call<{ contacts: ContactAttempt[] }>(`/api/cases/${id}/contacts`),
  payments: (id: string) => call<{ payments: PaymentRecord[] }>(`/api/cases/${id}/payments`),
  archive: (page = 1, pageSize = 10) =>
    call<{ archived: ArchivedCase[]; total: number; page: number; pageSize: number }>(
      `/api/cases/archive?page=${page}&pageSize=${pageSize}`
    ),
  agents: () => call<{ agents: AgentOption[] }>("/api/agents"),
  imports: () => call<{ batches: ImportReport[] }>("/api/import-batches"),
  score: (id: string) => call<{ score: CaseScore }>(`/api/cases/${id}/score`),
  allocation: (id: string) =>
    call<{ decisions: AllocationDecision[]; preview: AllocationPreview | null }>(`/api/cases/${id}/allocation`),

  changeStatus: (id: string, status: CaseStatus, reason?: string) =>
    call<{ case: Case }>(`/api/cases/${id}/status`, json("POST", reason ? { status, reason } : { status })),
  addNote: (id: string, body: { content: string; isPrivate?: boolean }) =>
    call<{ note: CaseNote }>(`/api/cases/${id}/notes`, json("POST", body)),
  logContact: (
    id: string,
    body: { channel: ContactAttempt["channel"]; outcome: ContactAttempt["outcome"]; notes?: string }
  ) => call<{ contact: ContactAttempt; caseStatus: CaseStatus }>(`/api/cases/${id}/contacts`, json("POST", body)),
  recordPayment: (
    id: string,
    body: { amount: string; paymentMethod: string; referenceNumber?: string; notes?: string }
  ) => call<{ payment: PaymentRecord; case: Case }>(`/api/cases/${id}/payments`, json("POST", body)),
  assignAgent: (id: string, agentId: string | null) =>
    call<{ case: Case }>(`/api/cases/${id}/assignee`, json("POST", { agentId })),
  allocate: (id: string, body: AllocateBody) =>
    call<{ allocated: boolean; reason: string | null; decision: AllocationDecision | null; case: Case }>(
      `/api/cases/${id}/allocate`,
      json("POST", body)
    ),
  batchAllocate: (caseIds?: string[]) =>
    call<BatchReport>("/api/allocations/batch", json("POST", caseIds ? { caseIds } : {})),
  importCsv: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return call<{ batch: ImportReport; caseIds: string[]; customersCreated: number }>("/api/cases/import", {
      method: "POST",
      body: form,
    });
  },
};
