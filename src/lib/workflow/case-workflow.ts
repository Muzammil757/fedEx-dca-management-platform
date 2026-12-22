// Case status workflow: the one definition of which transitions exist and
// who may make them (docs/PLAN.md section 6, "Workflow decisions").
// Pure and free of server imports: the status service enforces it, and the
// UI uses allowedTransitions() to offer only what the server will accept.
import type { UserRole } from "@/lib/db/schema";

export const CASE_STATUSES = [
  "unassigned",
  "allocated",
  "contacted",
  "negotiating",
  "payment_plan",
  "escalated",
  "legal_review",
  "resolved",
  "closed",
  "written_off",
] as const;
export type CaseStatus = (typeof CASE_STATUSES)[number];

export const OPEN_STATUSES: readonly CaseStatus[] = [
  "unassigned",
  "allocated",
  "contacted",
  "negotiating",
  "payment_plan",
  "escalated",
  "legal_review",
];

export const isOpenStatus = (status: CaseStatus) => OPEN_STATUSES.includes(status);

// Finished cases: they leave the active lists (the Completed Cases list and
// the engine's history still use them). A resolved case stays active until
// the admin closes it.
export const FINISHED_STATUSES: readonly CaseStatus[] = ["closed", "written_off"];
export const isActiveStatus = (status: CaseStatus) => !FINISHED_STATUSES.includes(status);

export type WorkflowActor = {
  id: string;
  role: UserRole;
  agencyId: string | null;
};

export type WorkflowCase = {
  status: CaseStatus;
  dcaAgencyId: string | null;
  assignedAgentId: string | null;
};

// Who may make a transition.
//  agency:           a DCA user holding the case (its agency's manager, or the assigned agent)
//  agency_or_admin:  the above, or the enterprise admin
//  manager_or_admin: the case agency's manager, or the enterprise admin
//  admin:            the enterprise admin only
type Who = "agency" | "agency_or_admin" | "manager_or_admin" | "admin";

type Rule = {
  from: readonly CaseStatus[];
  to: CaseStatus;
  who: Who;
  reasonRequired?: boolean;
  // Extra condition on the case (e.g. reopen target depends on the agency).
  when?: (c: WorkflowCase) => boolean;
};

// Allocation (unassigned -> allocated) is not a status change: it happens
// when an admin sets the case's agency. Automatic moves (first reached
// contact, fully paid) are made by the services, not through this table.
const RULES: readonly Rule[] = [
  { from: ["allocated"], to: "contacted", who: "agency" },
  { from: ["contacted", "escalated"], to: "negotiating", who: "agency_or_admin" },
  { from: ["negotiating"], to: "payment_plan", who: "agency_or_admin" },
  {
    from: ["unassigned", "allocated", "contacted", "negotiating", "payment_plan"],
    to: "escalated",
    who: "manager_or_admin",
  },
  { from: ["escalated"], to: "legal_review", who: "admin" },
  {
    from: ["negotiating", "payment_plan", "legal_review"],
    to: "resolved",
    who: "admin",
    reasonRequired: true,
  },
  { from: ["legal_review"], to: "written_off", who: "admin", reasonRequired: true },
  // Closing archives the case (completed_cases_archive); closed is final.
  { from: ["resolved"], to: "closed", who: "admin" },
  {
    from: ["resolved", "written_off"],
    to: "allocated",
    who: "admin",
    reasonRequired: true,
    when: (c) => c.dcaAgencyId !== null,
  },
  {
    from: ["resolved", "written_off"],
    to: "unassigned",
    who: "admin",
    reasonRequired: true,
    when: (c) => c.dcaAgencyId === null,
  },
];

function holdsCase(actor: WorkflowActor, c: WorkflowCase): boolean {
  if (!actor.agencyId || c.dcaAgencyId !== actor.agencyId) return false;
  if (actor.role === "dca_manager") return true;
  return actor.role === "dca_agent" && c.assignedAgentId === actor.id;
}

function mayAct(who: Who, actor: WorkflowActor, c: WorkflowCase): boolean {
  const isAdmin = actor.role === "enterprise_admin";
  switch (who) {
    case "agency":
      return holdsCase(actor, c);
    case "agency_or_admin":
      return isAdmin || holdsCase(actor, c);
    case "manager_or_admin":
      return isAdmin || (actor.role === "dca_manager" && holdsCase(actor, c));
    case "admin":
      return isAdmin;
  }
}

function ruleFor(c: WorkflowCase, to: CaseStatus): Rule | undefined {
  return RULES.find(
    (rule) => rule.to === to && rule.from.includes(c.status) && (!rule.when || rule.when(c))
  );
}

export type TransitionCheck =
  | { ok: true; reasonRequired: boolean }
  | { ok: false; error: "invalid_transition" | "forbidden"; message: string };

// Can `actor` move case `c` to `to`? invalid_transition: the workflow has no
// such step (409). forbidden: the step exists but not for this role (403).
export function checkTransition(
  c: WorkflowCase,
  to: CaseStatus,
  actor: WorkflowActor
): TransitionCheck {
  const rule = ruleFor(c, to);
  if (!rule) {
    return {
      ok: false,
      error: "invalid_transition",
      message: `A case cannot move from ${c.status} to ${to}`,
    };
  }
  if (!mayAct(rule.who, actor, c)) {
    return {
      ok: false,
      error: "forbidden",
      message: `Your role cannot move a case from ${c.status} to ${to}`,
    };
  }
  return { ok: true, reasonRequired: Boolean(rule.reasonRequired) };
}

export type AllowedTransition = { to: CaseStatus; reasonRequired: boolean };

// Every status `actor` may move case `c` to, for menus and buttons.
export function allowedTransitions(
  c: WorkflowCase,
  actor: WorkflowActor
): AllowedTransition[] {
  return RULES.filter(
    (rule) =>
      rule.from.includes(c.status) &&
      (!rule.when || rule.when(c)) &&
      mayAct(rule.who, actor, c)
  ).map((rule) => ({ to: rule.to, reasonRequired: Boolean(rule.reasonRequired) }));
}

// Other case actions, mirroring the services' checks, so the UI shows a
// control only when the server will accept it (docs/PLAN.md section 6).

// Contact attempts: the case's agency (manager or assigned agent), open cases.
export const canLogContact = (c: WorkflowCase, actor: WorkflowActor) =>
  isOpenStatus(c.status) && holdsCase(actor, c);

// Payments: the case's agency or the admin, on an open case with an agency.
export const canRecordPayment = (c: WorkflowCase, actor: WorkflowActor) =>
  isOpenStatus(c.status) &&
  c.dcaAgencyId !== null &&
  (actor.role === "enterprise_admin" || holdsCase(actor, c));

// Agent assignment: the manager of the case's agency, open cases.
export const canAssignAgent = (c: WorkflowCase, actor: WorkflowActor) =>
  isOpenStatus(c.status) && actor.role === "dca_manager" && holdsCase(actor, c);

// Allocation to an agency: the admin, open cases.
export const canAllocate = (c: WorkflowCase, actor: WorkflowActor) =>
  isOpenStatus(c.status) && actor.role === "enterprise_admin";

// Private notes: the enterprise only.
export const canWritePrivateNote = (actor: WorkflowActor) => actor.role === "enterprise_admin";

// Derived fields kept in step with the status.
export const isEscalatedStatus = (status: CaseStatus) =>
  status === "escalated" || status === "legal_review";

type CaseStage =
  | "initial_contact"
  | "follow_up"
  | "negotiation"
  | "payment_plan"
  | "legal_review"
  | "escalated";

const STAGE_FOR_STATUS: Partial<Record<CaseStatus, CaseStage>> = {
  unassigned: "initial_contact",
  allocated: "initial_contact",
  contacted: "follow_up",
  negotiating: "negotiation",
  payment_plan: "payment_plan",
  escalated: "escalated",
  legal_review: "legal_review",
};

// Final states keep the stage the case reached.
export function stageFor(status: CaseStatus, current: CaseStage | null): CaseStage | null {
  return STAGE_FOR_STATUS[status] ?? current;
}

// Contact outcomes that mean the customer was reached; the first one moves
// an allocated case to contacted.
export const REACHED_OUTCOMES = ["reached", "promise_to_pay", "refused", "dispute"] as const;
