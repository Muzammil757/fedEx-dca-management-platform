/**
 * Core Data Types - Single Source of Truth
 * All pages consume these types for consistency
 */

import type {
  ContactChannel,
  ContactOutcome,
  agencyStatusEnum,
  casePriorityEnum,
  caseStageEnum,
  caseStatusEnum,
  UserRole,
} from "@/lib/db/schema";

// ============================================
// CORE ENTITIES
// ============================================

export type CustomerSegment = "consumer" | "commercial";

export interface Customer {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  alternatePhone: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  creditScore: number | null;
  riskLevel: "low" | "medium" | "high" | "critical" | null;
  segment: CustomerSegment;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DcaAgency {
  id: string;
  userId: string | null;
  agencyName: string;
  contactEmail: string | null;
  contactPhone: string | null;
  status: AgencyStatus;
  specialization: string | null;
  specializations: CustomerSegment[];
  maxActiveCases: number;
  performanceTarget: string;
  commissionRate: string;
  notes: string | null;
  joinedDate: string;
  createdAt: string;
}

export interface Case {
  id: string;
  caseNumber: string;
  customerId: string;
  dcaAgencyId: string | null;
  assignedBy: string | null;
  assignedAt: string | null;
  assignedAgentId: string | null;
  closedAt: string | null;
  originalAmount: string;
  overdueAmount: string;
  paidAmount: string;
  status: CaseStatus;
  priority: CasePriority;
  // Computed (docs/PLAN.md section 6): days since the due date, and the SLA
  // status from the enterprise's policy for the case's priority.
  agingDays: number;
  dueDate: string | null;
  // The next open SLA deadline and the whole hours to it (negative once
  // breached); null when no window is open.
  slaDeadline: string | null;
  timeRemaining: number | null;
  slaStatus: SlaStatus;
  sla: CaseSla;
  firstContactAt: string | null;
  resolvedAt: string | null;
  statusChangedAt: string | null;
  slaExtensionHours: number;
  // On the agency's review list (automation rule).
  reviewFlaggedAt: string | null;
  reviewReason: string | null;
  stage: CaseStage;
  isEscalated: boolean;
  isPaused: boolean;
  pauseReason: string | null;
  // Engine output: 0-1 recovery probability as a decimal string, and the
  // 0-100 priority percentile among open cases. Null until first scored.
  recoveryProbability: string | null;
  priorityScore: number | null;
  lastContact: string | null;
  nextFollowUp: string | null;
  contactAttempts: number;
  notes: string | null;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  // Joined data
  customer?: Customer;
  dcaAgency?: DcaAgency;
  assignedByUser?: { id: string; name: string } | null;
}

export interface Activity {
  id: string;
  userId: string | null;
  userEmail: string | null;
  userRole: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  entityName: string | null;
  description: string | null;
  oldValues: Record<string, unknown> | null;
  newValues: Record<string, unknown> | null;
  createdAt: string;
}

// People shown next to notes, contacts, payments and timeline entries.
export interface PersonRef {
  id: string;
  name: string;
  role: UserRole;
}

export interface CaseNote {
  id: string;
  caseId: string;
  content: string;
  noteType: "general" | "contact" | "payment" | "escalation" | "legal" | "system";
  isPrivate: boolean;
  createdAt: string;
  author: PersonRef | null;
}

export interface ContactAttempt {
  id: string;
  caseId: string;
  channel: ContactChannel;
  outcome: ContactOutcome;
  notes: string | null;
  attemptedAt: string;
  agent: PersonRef | null;
}

export interface PaymentRecord {
  id: string;
  caseId: string;
  amount: string;
  paymentDate: string;
  paymentMethod: string | null;
  referenceNumber: string | null;
  notes: string | null;
  recordedBy: PersonRef | null;
  createdAt: string;
}

// A closed case, as written to completed_cases_archive when it was closed.
export interface ArchivedCase {
  id: string;
  caseId: string | null;
  caseNumber: string;
  customerName: string | null;
  dcaAgencyId: string | null;
  dcaAgencyName: string | null;
  resolutionType: "full_payment" | "partial_settlement" | null;
  originalAmount: string | null;
  recoveredAmount: string | null;
  recoveryPercentage: string | null;
  totalDays: number | null;
  closedAt: string | null;
}

// One entry of a case's timeline: audit events, notes, contacts and payments
// merged and sorted newest first.
export interface TimelineItem {
  id: string;
  kind: "event" | "note" | "contact" | "payment";
  at: string;
  actor: PersonRef | null;
  summary: string;
  details: Record<string, unknown> | null;
}

// ============================================
// ENUMS
// ============================================

// Derived from the Postgres enums in schema.ts (type-only import).
export type CaseStatus = (typeof caseStatusEnum.enumValues)[number];

export type CasePriority = (typeof casePriorityEnum.enumValues)[number];

export type AgencyStatus = (typeof agencyStatusEnum.enumValues)[number];

export type SlaStatus = "not-started" | "on-track" | "at-risk" | "breached" | "met";

export type SlaWindowState = "on_track" | "at_risk" | "breached" | "met" | "missed";

// The two SLA windows of a case (src/server/engine/sla.ts).
export interface CaseSla {
  status: SlaStatus;
  priority: CasePriority;
  firstContactDueAt: string | null;
  firstContactState: SlaWindowState | null;
  resolveDueAt: string | null;
  resolveState: SlaWindowState | null;
  nextDueAt: string | null;
  hoursRemaining: number | null;
  breachedAt: string | null;
  extensionHours: number;
}

export type CaseStage = (typeof caseStageEnum.enumValues)[number];

// ============================================
// COMPUTED / AGGREGATED DATA
// ============================================

export interface DashboardMetrics {
  totalCases: number;
  activeCases: number;
  resolvedCases: number;
  unassignedCases: number;
  totalOverdue: number;
  totalRecovered: number;
  recoveryRate: number;
  avgAgingDays: number;
  // Open cases only: overdue - paid, and that amount times the engine's
  // recovery probability (over the scored open cases).
  openCases: number;
  outstandingOpen: number;
  expectedRecoveryOpen: number;
  scoredOpenCases: number;
}

export interface SlaMetrics {
  onTrack: number;
  atRisk: number;
  breached: number;
  totalAlerts: number;
  breachRate: number;
  breachedOutstanding: number; // still owed on the breached cases
}

export interface DcaPerformanceData {
  agency: DcaAgency;
  totalCases: number;
  activeCases: number;
  resolvedCases: number;
  recoveryRate: number;
  avgResolutionDays: number;
  slaCompliance: number;
  totalRecovered: number;
  rank: number;
  trend: "up" | "down" | "stable";
}

// Section 8 KPIs (docs/PLAN.md) over the cases the caller sees. Percentages
// are 0..100; null when there is nothing to measure.
export interface MonthlyTrendPoint {
  month: string; // YYYY-MM
  finishedCases: number;
  recoveryRate: number | null; // paid ÷ overdue of the cases finished that month
  slaCompliance: number | null;
  escalationRate: number | null;
  medianFirstContactHours: number | null;
  totalRecovered: number; // payments received that month
}

export interface CostOfCollection {
  agencyId: string;
  agencyName: string;
  totalRecovered: number;
  commissionCost: number;
  costPercent: number | null; // commission ÷ recovered
}

export interface DashboardKpis {
  windowDays: number; // SLA compliance, first contact and audit coverage
  recoveryRate12m: number | null;
  avgAgeingOpenDays: number | null;
  escalationRate: number | null; // escalated open cases ÷ open cases
  slaCompliance: number | null;
  slaCasesDue: number;
  medianFirstContactHours: number | null;
  costOfCollection: CostOfCollection[]; // last 12 months
  auditCoverage: { audited: number; total: number; percent: number | null };
  ageingBuckets: { label: string; cases: number }[]; // open cases, days past due
  trend: MonthlyTrendPoint[]; // last 12 months, oldest first
}

export interface CasesByStatus {
  unassigned: number;
  allocated: number;
  negotiating: number;
  payment_plan: number;
  legal_review: number;
  resolved: number;
  closed: number;
  written_off: number;
}

export interface CasesByPriority {
  low: number;
  medium: number;
  high: number;
  critical: number;
}

// ============================================
// UNIFIED APP DATA
// ============================================

export interface AppData {
  // Core entities
  cases: Case[];
  customers: Customer[];
  dcaAgencies: DcaAgency[];
  activities: Activity[];
  
  // Computed metrics
  dashboardMetrics: DashboardMetrics;
  slaMetrics: SlaMetrics;
  casesByStatus: CasesByStatus;
  casesByPriority: CasesByPriority;
  dcaPerformance: DcaPerformanceData[];
  kpis: DashboardKpis;

  // Filtered views (derived from cases)
  criticalCases: Case[];
  slaBreachchedCases: Case[];
  atRiskCases: Case[];
  recentlyUpdatedCases: Case[];
  recentActivities: Activity[];
  
  // User info
  user: {
    id: string;
    email: string;
    name: string;
    role: UserRole;
  } | null;
}

// ============================================
// API RESPONSE TYPES
// ============================================

export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
}

export interface CreateCaseInput {
  customerId: string;
  originalAmount: number;
  overdueAmount: number;
  dueDate?: string;
  notes?: string;
}
