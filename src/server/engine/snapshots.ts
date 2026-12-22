// Monthly agency snapshots for dca_performance_metrics (docs/PLAN.md
// section 8 KPIs, per agency and month). Pure: rows in, figures out.
//   recovery rate      = paid ÷ overdue of the cases finished in the month
//   SLA compliance     = met ÷ due (src/server/engine/sla.ts) in the month
//   avg days to resolve= mean days from allocation to finish, finished cases
//   total recovered    = payments received in the month
//   commission cost    = total recovered × the agency's commission rate
//   escalation rate    = escalations in the month ÷ cases active in it
//   first contact      = median hours from allocation to first contact,
//                        for first contacts made in the month
import { inRange, mean, median, monthRange } from "./metrics";
import { RECOVERED_SHARE } from "./model";
import {
  complianceBetween,
  finishedAtOf,
  HOUR_MS,
  type SlaCaseInput,
  type SlaPolicyInput,
  type SlaPriority,
} from "./sla";
import { DAY_MS } from "./segments";

export type SnapshotCase = SlaCaseInput & {
  id: string;
  dcaAgencyId: string;
  overdueCents: number;
  paidCents: number;
  // Only with policiesByEnterprise (a DCA's cases from several enterprises).
  enterpriseOrgId?: string;
};

export type SnapshotAgency = { id: string; commissionRate: number };

export type SnapshotInput = {
  cases: readonly SnapshotCase[];
  payments: readonly { caseId: string; cents: number; at: Date }[];
  escalations: readonly { caseId: string; at: Date }[];
  agencies: readonly SnapshotAgency[];
  policies: ReadonlyMap<SlaPriority, SlaPolicyInput>;
  // Each case judged by its own enterprise's policies; `policies` is the
  // fallback for an enterprise without an entry.
  policiesByEnterprise?: ReadonlyMap<string, ReadonlyMap<SlaPriority, SlaPolicyInput>>;
};

function complianceOf(input: SnapshotInput, cases: readonly SnapshotCase[], from: Date, to: Date) {
  if (!input.policiesByEnterprise) return complianceBetween(cases, input.policies, from, to);
  const groups = new Map<string, SnapshotCase[]>();
  for (const c of cases) {
    const key = c.enterpriseOrgId ?? "";
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  let met = 0;
  let breached = 0;
  for (const [enterprise, group] of groups) {
    const t = complianceBetween(group, input.policiesByEnterprise.get(enterprise) ?? input.policies, from, to);
    met += t.met;
    breached += t.breached;
  }
  const total = met + breached;
  return { met, breached, total, rate: total > 0 ? met / total : null };
}

export type Snapshot = {
  agencyId: string;
  periodStart: string;
  periodEnd: string;
  totalCases: number;
  activeCases: number;
  recoveredCases: number;
  finishedCases: number;
  recoveryRate: number | null;
  slaCompliance: number | null;
  avgResolutionDays: number | null;
  totalRecoveredCents: number;
  commissionCostCents: number;
  escalationRate: number | null;
  medianFirstContactHours: number | null;
  rank: number | null;
  trend: "up" | "down" | "stable" | null;
};

const round1 = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);
const dateOnly = (d: Date) => d.toISOString().slice(0, 10);

// The figures over [start, end) for the allocated cases `include` keeps:
// one agency for a snapshot, or every case the caller sees for a dashboard.
export function periodFigures(
  input: SnapshotInput,
  include: (c: SnapshotCase) => boolean,
  start: Date,
  end: Date
) {
  const mine = input.cases.filter((c) => c.assignedAt && include(c));
  const ids = new Set(mine.map((c) => c.id));
  const agencyOf = new Map(mine.map((c) => [c.id, c.dcaAgencyId]));
  const rateOf = new Map(input.agencies.map((a) => [a.id, a.commissionRate]));
  const finishedOf = (c: SnapshotCase) => finishedAtOf(c);
  const active = mine.filter((c) => {
    const f = finishedOf(c);
    return c.assignedAt!.getTime() < end.getTime() && (!f || f.getTime() >= start.getTime());
  });
  const openAtEnd = mine.filter((c) => {
    const f = finishedOf(c);
    return c.assignedAt!.getTime() < end.getTime() && (!f || f.getTime() >= end.getTime());
  });
  const finished = mine.filter((c) => inRange(finishedOf(c), start, end));
  const recovered = finished.filter((c) => c.status === "closed" && c.paidCents >= RECOVERED_SHARE * c.overdueCents);
  const overdue = finished.reduce((s, c) => s + c.overdueCents, 0);
  const paid = finished.reduce((s, c) => s + Math.min(c.paidCents, c.overdueCents), 0);
  const sla = complianceOf(input, mine, start, new Date(end.getTime() - 1));
  const receivedPayments = input.payments.filter((p) => ids.has(p.caseId) && inRange(p.at, start, end));
  const received = receivedPayments.reduce((s, p) => s + p.cents, 0);
  const commission = receivedPayments.reduce((s, p) => s + (p.cents * (rateOf.get(agencyOf.get(p.caseId)!) ?? 0)) / 100, 0);
  const escalations = input.escalations.filter((e) => ids.has(e.caseId) && inRange(e.at, start, end)).length;
  const firstContacts = mine
    .filter((c) => inRange(c.firstContactAt, start, end))
    .map((c) => (c.firstContactAt!.getTime() - c.assignedAt!.getTime()) / HOUR_MS);
  const days = finished.map((c) => (finishedOf(c)!.getTime() - c.assignedAt!.getTime()) / DAY_MS);

  return {
    totalCases: active.length,
    activeCases: openAtEnd.length,
    recoveredCases: recovered.length,
    finishedCases: finished.length,
    recoveryRate: overdue > 0 ? round1((paid / overdue) * 100) : null,
    slaCompliance: sla.rate === null ? null : round1(sla.rate * 100),
    slaCasesDue: sla.total,
    avgResolutionDays: days.length ? Math.round(mean(days)!) : null,
    totalRecoveredCents: received,
    commissionCostCents: Math.round(commission),
    escalationRate: active.length ? round1((escalations / active.length) * 100) : null,
    medianFirstContactHours: round1(median(firstContacts)),
  };
}

const oneMonth = (input: SnapshotInput, agency: SnapshotAgency, start: Date, end: Date) =>
  periodFigures(input, (c) => c.dcaAgencyId === agency.id, start, end);

// Snapshots for the `months` months ending with the month of `now`
// (offset 0), oldest first, with rank (by recovery rate, among agencies
// that finished cases) and trend against the month before.
export function buildSnapshots(input: SnapshotInput, now: Date, months: number): Snapshot[] {
  const result: Snapshot[] = [];
  for (let offset = months - 1; offset >= 0; offset -= 1) {
    const { start, end } = monthRange(now, offset);
    const prev = monthRange(now, offset + 1);
    const rows = input.agencies.map((agency) => ({
      agency,
      figures: oneMonth(input, agency, start, end),
      before: oneMonth(input, agency, prev.start, prev.end),
    }));
    const ranked = rows
      .filter((r) => r.figures.recoveryRate !== null)
      .sort((a, b) => b.figures.recoveryRate! - a.figures.recoveryRate! || a.agency.id.localeCompare(b.agency.id));
    for (const r of rows) {
      const rank = ranked.indexOf(r);
      const now = r.figures.recoveryRate;
      const was = r.before.recoveryRate;
      const trend = now === null || was === null ? null : now - was > 1 ? "up" : was - now > 1 ? "down" : "stable";
      result.push({
        agencyId: r.agency.id,
        periodStart: dateOnly(start),
        periodEnd: dateOnly(new Date(end.getTime() - DAY_MS)),
        ...r.figures,
        rank: rank >= 0 ? rank + 1 : null,
        trend,
      });
    }
  }
  return result;
}
