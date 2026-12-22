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
};

export type SnapshotAgency = { id: string; commissionRate: number };

export type SnapshotInput = {
  cases: readonly SnapshotCase[];
  payments: readonly { caseId: string; cents: number; at: Date }[];
  escalations: readonly { caseId: string; at: Date }[];
  agencies: readonly SnapshotAgency[];
  policies: ReadonlyMap<SlaPriority, SlaPolicyInput>;
};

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

function oneMonth(input: SnapshotInput, agency: SnapshotAgency, start: Date, end: Date) {
  const mine = input.cases.filter((c) => c.dcaAgencyId === agency.id && c.assignedAt);
  const ids = new Set(mine.map((c) => c.id));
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
  const sla = complianceBetween(mine, input.policies, start, new Date(end.getTime() - 1));
  const received = input.payments.filter((p) => ids.has(p.caseId) && inRange(p.at, start, end)).reduce((s, p) => s + p.cents, 0);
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
    avgResolutionDays: days.length ? Math.round(mean(days)!) : null,
    totalRecoveredCents: received,
    commissionCostCents: Math.round((received * agency.commissionRate) / 100),
    escalationRate: active.length ? round1((escalations / active.length) * 100) : null,
    medianFirstContactHours: round1(median(firstContacts)),
  };
}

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
