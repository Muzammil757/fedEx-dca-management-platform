// Database rows -> the API shapes the pages read (src/lib/data/types.ts).
// Moved unchanged from the old /api/app-data route.
import type {
  ActivityLog,
  Case as CaseRow,
  Customer as CustomerRow,
  DcaAgency as AgencyRow,
} from "@/lib/db/schema";
import type { Activity, Case, Customer, DcaAgency } from "@/lib/data/types";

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
    performanceTarget: a.performanceTarget || "75.00",
    commissionRate: a.commissionRate || "10.00",
    notes: a.notes ?? null,
    joinedDate: a.joinedDate || new Date().toISOString().split("T")[0],
    createdAt: iso(a.createdAt),
  };
}

export function toCaseDto(
  c: CaseRow & {
    customer?: CustomerRow | null;
    dcaAgency?: (Partial<AgencyRow> & Pick<AgencyRow, "id" | "agencyName">) | null;
    assignedByUser?: { id: string; name: string } | null;
  }
): Case {
  return {
    id: c.id,
    caseNumber: c.caseNumber,
    customerId: c.customerId,
    dcaAgencyId: c.dcaAgencyId,
    assignedBy: c.assignedBy,
    assignedAt: c.assignedAt?.toISOString() || null,
    assignedAgentId: c.assignedAgentId,
    originalAmount: c.originalAmount,
    overdueAmount: c.overdueAmount,
    paidAmount: c.paidAmount || "0",
    status: c.status,
    priority: c.priority,
    agingDays: c.agingDays || 0,
    dueDate: c.dueDate || null,
    slaDeadline: c.slaDeadline?.toISOString() || null,
    timeRemaining: c.timeRemaining || null,
    slaStatus: c.slaStatus as Case["slaStatus"],
    stage: c.stage as Case["stage"],
    isEscalated: c.isEscalated || false,
    isPaused: c.isPaused || false,
    pauseReason: c.pauseReason || null,
    aiProbability: c.aiProbability || null,
    aiNextAction: c.aiNextAction || null,
    aiEstResolution: c.aiEstResolution || null,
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
