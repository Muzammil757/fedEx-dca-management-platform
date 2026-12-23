// SLA status, computed from dates (docs/PLAN.md section 6, "SLA, automation
// and governance decisions"). Pure: no database, the time is an argument.
//
// Two windows run from allocation (assigned_at):
//   first contact: until first_contact_at, within firstContactHours;
//   resolve:       until the case finished, within resolveHours plus any
//                  extension an admin granted.
// A window that is still open is at risk once atRiskPercent of it is used.
// Final cases: resolved and closed finish when they were resolved; a
// written-off case is judged by its write-off date.
import { DAY_MS } from "./segments";

export const HOUR_MS = 60 * 60 * 1000;

export type SlaPriority = "critical" | "high" | "medium" | "low";

export type SlaPolicyInput = {
  priority: SlaPriority;
  firstContactHours: number;
  resolveHours: number;
  atRiskPercent: number;
};

// Used when an enterprise has no row for a priority (same values as the
// migration's defaults).
export const DEFAULT_SLA_POLICIES: Record<SlaPriority, SlaPolicyInput> = {
  critical: { priority: "critical", firstContactHours: 24, resolveHours: 30 * 24, atRiskPercent: 80 },
  high: { priority: "high", firstContactHours: 48, resolveHours: 45 * 24, atRiskPercent: 80 },
  medium: { priority: "medium", firstContactHours: 72, resolveHours: 60 * 24, atRiskPercent: 80 },
  low: { priority: "low", firstContactHours: 120, resolveHours: 90 * 24, atRiskPercent: 80 },
};

export type SlaCaseInput = {
  status: string;
  priority: SlaPriority;
  assignedAt: Date | null;
  firstContactAt: Date | null;
  resolvedAt: Date | null;
  closedAt: Date | null;
  statusChangedAt: Date | null;
  slaExtensionHours: number;
};

// Overall status, as the API and pages show it.
export type SlaStatus = "not-started" | "on-track" | "at-risk" | "breached" | "met";

// One window: open (on_track / at_risk / breached) or done (met / missed).
export type WindowState = "on_track" | "at_risk" | "breached" | "met" | "missed";

export type SlaWindow = {
  kind: "first_contact" | "resolve";
  startAt: Date;
  dueAt: Date;
  doneAt: Date | null;
  state: WindowState;
  // Share of the window used (0..1+) at `now`, or at doneAt when done.
  usedShare: number;
  // When the window was breached (its due time), if it was.
  breachedAt: Date | null;
};

export type SlaResult = {
  status: SlaStatus;
  firstContact: SlaWindow | null;
  resolve: SlaWindow | null;
  // The earliest due time of a window that is still open.
  nextDueAt: Date | null;
  // Whole hours to nextDueAt (negative once breached); null if none is open.
  hoursRemaining: number | null;
  // The earliest breach, if any.
  breachedAt: Date | null;
};

const FINAL_STATUSES = new Set(["resolved", "closed", "written_off"]);
export const isFinalForSla = (status: string) => FINAL_STATUSES.has(status);

// When a final case finished, for its resolve window: resolved and closed
// cases at their resolution, written-off cases at the write-off. Null for
// an open case.
export function finishedAtOf(c: SlaCaseInput): Date | null {
  if (c.status === "written_off") return c.statusChangedAt ?? c.closedAt;
  if (c.status === "resolved" || c.status === "closed") {
    return c.resolvedAt ?? c.closedAt ?? c.statusChangedAt;
  }
  return null;
}

function window(
  kind: SlaWindow["kind"],
  startAt: Date,
  hours: number,
  doneAt: Date | null,
  final: boolean,
  atRiskPercent: number,
  now: Date
): SlaWindow {
  const length = Math.max(1, hours) * HOUR_MS;
  const dueAt = new Date(startAt.getTime() + length);
  const at = doneAt ?? now;
  const usedShare = Math.max(0, (at.getTime() - startAt.getTime()) / length);

  let state: WindowState;
  if (doneAt) state = doneAt.getTime() <= dueAt.getTime() ? "met" : "missed";
  // A final case that never did this step missed it.
  else if (final) state = "missed";
  else if (now.getTime() > dueAt.getTime()) state = "breached";
  else if (usedShare * 100 >= atRiskPercent) state = "at_risk";
  else state = "on_track";

  const breachedAt = state === "missed" || state === "breached" ? dueAt : null;
  return { kind, startAt, dueAt, doneAt, state, usedShare, breachedAt };
}

export function computeSla(c: SlaCaseInput, policy: SlaPolicyInput, now: Date): SlaResult {
  if (!c.assignedAt) {
    return { status: "not-started", firstContact: null, resolve: null, nextDueAt: null, hoursRemaining: null, breachedAt: null };
  }
  const final = isFinalForSla(c.status);
  const firstContact = window(
    "first_contact",
    c.assignedAt,
    policy.firstContactHours,
    c.firstContactAt,
    final,
    policy.atRiskPercent,
    now
  );
  const resolve = window(
    "resolve",
    c.assignedAt,
    policy.resolveHours + Math.max(0, c.slaExtensionHours),
    finishedAtOf(c),
    final,
    policy.atRiskPercent,
    now
  );
  const windows = [firstContact, resolve];

  const breaches = windows.map((w) => w.breachedAt).filter((d): d is Date => d !== null);
  const breachedAt = breaches.length ? new Date(Math.min(...breaches.map((d) => d.getTime()))) : null;

  let status: SlaStatus;
  if (breachedAt) status = "breached";
  else if (final) status = "met";
  else if (windows.some((w) => w.state === "at_risk")) status = "at-risk";
  else status = "on-track";

  const open = windows.filter((w) => !w.doneAt && !final);
  const nextDueAt = open.length ? new Date(Math.min(...open.map((w) => w.dueAt.getTime()))) : null;
  const hoursRemaining = nextDueAt ? Math.floor((nextDueAt.getTime() - now.getTime()) / HOUR_MS) : null;

  return { status, firstContact, resolve, nextDueAt, hoursRemaining, breachedAt };
}

export function policyFor(
  policies: ReadonlyMap<SlaPriority, SlaPolicyInput>,
  priority: SlaPriority
): SlaPolicyInput {
  return policies.get(priority) ?? DEFAULT_SLA_POLICIES[priority];
}

export type SlaOutcome = "met" | "breached";

// Whether the case's SLA outcome was settled in [from, to], and how:
// - a final case counts when it finished in the window (met or breached);
// - an open case counts only once it breached, if the breach fell in the
//   window (an open case that has not breached is not due yet).
// Null when the case does not count for this window.
export function slaOutcomeBetween(
  c: SlaCaseInput,
  policy: SlaPolicyInput,
  from: Date,
  to: Date
): SlaOutcome | null {
  if (!c.assignedAt) return null;
  const result = computeSla(c, policy, to);
  const inWindow = (d: Date | null) => d !== null && d.getTime() >= from.getTime() && d.getTime() <= to.getTime();
  if (isFinalForSla(c.status)) {
    const finished = finishedAtOf(c);
    if (!inWindow(finished)) return null;
    return result.status === "breached" ? "breached" : "met";
  }
  return inWindow(result.breachedAt) ? "breached" : null;
}

export type ComplianceTally = { met: number; breached: number; total: number; rate: number | null };

// SLA compliance = cases that met both windows ÷ cases due (docs/PLAN.md
// section 8), over [from, to].
export function complianceBetween(
  cases: readonly SlaCaseInput[],
  policies: ReadonlyMap<SlaPriority, SlaPolicyInput>,
  from: Date,
  to: Date
): ComplianceTally {
  let met = 0;
  let breached = 0;
  for (const c of cases) {
    const outcome = slaOutcomeBetween(c, policyFor(policies, c.priority), from, to);
    if (outcome === "met") met += 1;
    else if (outcome === "breached") breached += 1;
  }
  const total = met + breached;
  return { met, breached, total, rate: total > 0 ? met / total : null };
}

// Rule 3's window and minimum sample (docs/PLAN.md section 6).
export const AGENCY_COMPLIANCE_WINDOW_DAYS = 30;
export const AGENCY_COMPLIANCE_MIN_CASES = 10;

// Compliance over the last 30 days, as a percentage, or null when fewer
// than AGENCY_COMPLIANCE_MIN_CASES cases finished in the window.
export function agencyCompliance30d(
  cases: readonly SlaCaseInput[],
  policies: ReadonlyMap<SlaPriority, SlaPolicyInput>,
  now: Date
): { percent: number | null; finished: number; tally: ComplianceTally } {
  const from = new Date(now.getTime() - AGENCY_COMPLIANCE_WINDOW_DAYS * DAY_MS);
  const tally = complianceBetween(cases, policies, from, now);
  const finished = cases.filter((c) => {
    const f = isFinalForSla(c.status) ? finishedAtOf(c) : null;
    return f !== null && f.getTime() >= from.getTime() && f.getTime() <= now.getTime();
  }).length;
  const percent =
    finished >= AGENCY_COMPLIANCE_MIN_CASES && tally.rate !== null ? Math.round(tally.rate * 1000) / 10 : null;
  return { percent, finished, tally };
}
