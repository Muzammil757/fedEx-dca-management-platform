// Database rows -> the API shapes the pages read (src/lib/data/types.ts).
// Moved unchanged from the old /api/app-data route.
import type {
  ActivityLog,
  CaseNote as CaseNoteRow,
  CompletedCaseArchive as ArchiveRow,
  ContactAttempt as ContactAttemptRow,
  PaymentRecord as PaymentRow,
  Case as CaseRow,
  Customer as CustomerRow,
  DcaAgency as AgencyRow,
} from "@/lib/db/schema";
import type {
  Activity,
  ArchivedCase,
  Case,
  CaseNote,
  ContactAttempt,
  Customer,
  DcaAgency,
  PaymentRecord,
  PersonRef,
} from "@/lib/data/types";
import { computedCaseFields, defaultPolicies, type PolicyLookup } from "./sla-context";

const iso = (value: Date | null | undefined) =>
  value?.toISOString() || new Date().toISOString();

export function toCustomerDto(c: CustomerRow): Customer {
  return {
    id: c.id,
    name: c.name,
    email: c.email,
    phone: c.phone,
    alternatePhone: c.alternatePhone,
    address: c.address,
    city: c.city,
    state: c.state,
    pincode: c.pincode,
    creditScore: c.creditScore,
    riskLevel: c.riskLevel as Customer["riskLevel"],
    segment: c.segment,
    notes: c.notes,
    createdAt: iso(c.createdAt),
    updatedAt: iso(c.updatedAt),
  };
}

// Agency rows may be partial (list views select a few columns).
export function toAgencyDto(a: Partial<AgencyRow> & Pick<AgencyRow, "id" | "agencyName">): DcaAgency {
  return {
    id: a.id,
    userId: a.userId ?? null,
    agencyName: a.agencyName,
    contactEmail: a.contactEmail ?? null,
    contactPhone: a.contactPhone ?? null,
    status: (a.status ?? "active") as DcaAgency["status"],
    specialization: a.specialization ?? null,
    specializations: a.specializations ?? [],
    maxActiveCases: a.maxActiveCases ?? 50,
    performanceTarget: a.performanceTarget || "75.00",
    commissionRate: a.commissionRate || "10.00",
    notes: a.notes ?? null,
    joinedDate: a.joinedDate || new Date().toISOString().split("T")[0],
    createdAt: iso(a.createdAt),
  };
}

// Ageing and SLA are computed here from the enterprise's policies; pass
// the lookup the service loaded (the defaults apply only without one).
export function toCaseDto(
  c: CaseRow & {
    customer?: CustomerRow | null;
    dcaAgency?: (Partial<AgencyRow> & Pick<AgencyRow, "id" | "agencyName">) | null;
    assignedByUser?: { id: string; name: string } | null;
  },
  policies: PolicyLookup = defaultPolicies,
  now = new Date()
): Case {
  return {
    id: c.id,
    caseNumber: c.caseNumber,
    customerId: c.customerId,
    dcaAgencyId: c.dcaAgencyId,
    assignedBy: c.assignedBy,
    assignedAt: c.assignedAt?.toISOString() || null,
    assignedAgentId: c.assignedAgentId,
    closedAt: c.closedAt?.toISOString() ?? null,
    originalAmount: c.originalAmount,
    overdueAmount: c.overdueAmount,
    paidAmount: c.paidAmount || "0",
    status: c.status,
    priority: c.priority,
    dueDate: c.dueDate || null,
    ...computedCaseFields(c, policies, now),
    firstContactAt: c.firstContactAt?.toISOString() ?? null,
    resolvedAt: c.resolvedAt?.toISOString() ?? null,
    statusChangedAt: c.statusChangedAt?.toISOString() ?? null,
    slaExtensionHours: c.slaExtensionHours ?? 0,
    reviewFlaggedAt: c.reviewFlaggedAt?.toISOString() ?? null,
    reviewReason: c.reviewReason ?? null,
    stage: c.stage as Case["stage"],
    isEscalated: c.isEscalated || false,
    isPaused: c.isPaused || false,
    pauseReason: c.pauseReason || null,
    recoveryProbability: c.recoveryProbability ?? null,
    priorityScore: c.priorityScore ?? null,
    lastContact: c.lastContact?.toISOString() || null,
    nextFollowUp: c.nextFollowUp?.toISOString() || null,
    contactAttempts: c.contactAttempts || 0,
    notes: c.notes || null,
    tags: (c.tags as string[]) || [],
    createdAt: iso(c.createdAt),
    updatedAt: iso(c.updatedAt),
    customer: c.customer ? toCustomerDto(c.customer) : undefined,
    dcaAgency: c.dcaAgency ? toAgencyDto(c.dcaAgency) : undefined,
    assignedByUser: c.assignedByUser ?? null,
  };
}

export function toActivityDto(a: ActivityLog): Activity {
  return {
    id: a.id,
    userId: a.userId,
    userEmail: a.userEmail,
    userRole: a.userRole,
    action: a.action,
    entityType: a.entityType,
    entityId: a.entityId,
    entityName: a.entityName,
    description: a.description,
    oldValues: a.oldValues as Record<string, unknown> | null,
    newValues: a.newValues as Record<string, unknown> | null,
    createdAt: iso(a.createdAt),
  };
}

type PersonRow = { id: string; name: string; role: PersonRef["role"] } | null | undefined;

export const toPersonRef = (p: PersonRow): PersonRef | null =>
  p ? { id: p.id, name: p.name, role: p.role } : null;

export function toNoteDto(n: CaseNoteRow & { author?: PersonRow }): CaseNote {
  return {
    id: n.id,
    caseId: n.caseId,
    content: n.content,
    noteType: (n.noteType ?? "general") as CaseNote["noteType"],
    isPrivate: n.isPrivate ?? false,
    createdAt: iso(n.createdAt),
    author: toPersonRef(n.author),
  };
}

export function toContactDto(c: ContactAttemptRow & { agent?: PersonRow }): ContactAttempt {
  return {
    id: c.id,
    caseId: c.caseId,
    channel: c.channel,
    outcome: c.outcome,
    notes: c.notes,
    attemptedAt: iso(c.attemptedAt),
    agent: toPersonRef(c.agent),
  };
}

export function toPaymentDto(p: PaymentRow & { recordedByUser?: PersonRow }): PaymentRecord {
  return {
    id: p.id,
    caseId: p.caseId,
    amount: p.amount,
    paymentDate: iso(p.paymentDate),
    paymentMethod: p.paymentMethod,
    referenceNumber: p.referenceNumber,
    notes: p.notes,
    recordedBy: toPersonRef(p.recordedByUser),
    createdAt: iso(p.createdAt),
  };
}

export function toArchivedCaseDto(a: ArchiveRow): ArchivedCase {
  return {
    id: a.id,
    caseId: a.originalCaseId,
    caseNumber: a.caseNumber,
    customerName: a.customerName,
    dcaAgencyId: a.dcaAgencyId,
    dcaAgencyName: a.dcaAgencyName,
    resolutionType: a.resolutionType as ArchivedCase["resolutionType"],
    originalAmount: a.originalAmount,
    recoveredAmount: a.recoveredAmount,
    recoveryPercentage: a.recoveryPercentage,
    totalDays: a.totalDays,
    closedAt: a.closedAt?.toISOString() ?? null,
  };
}
