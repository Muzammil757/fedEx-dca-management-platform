// Training statistics from final cases (docs/PLAN.md 5.1 and "Engine
// decisions"). Built once per run from plain rows; every rate the engine
// uses is smoothed toward a wider rate with ALPHA pseudo-cases, so a small
// segment or a new agency starts near the average instead of at 0 or 1.
import { DAY_MS, segmentOf } from "./segments";

export const ALPHA = 10;
// A case counts as recovered if it closed with at least 80% of the overdue
// amount paid.
export const RECOVERED_SHARE = 0.8;
// SLA(a) looks at cases finished in this many days.
export const SLA_WINDOW_DAYS = 90;
// Used only when there is no history at all.
export const NEUTRAL_RATE = 0.5;

// A final case (closed or written off), as the services load it.
export type HistoricalCase = {
  status: "closed" | "written_off";
  overdueCents: number;
  paidCents: number;
  // Ageing at allocation: assigned_at (created_at if never allocated)
  // minus the due date.
  ageingDays: number;
  riskLevel: string | null;
  agencyId: string | null;
  slaBreached: boolean;
  // closed_at, or the last update for a written-off case.
  finishedAt: Date;
};

export type Tally = { n: number; recovered: number };
export type SlaTally = { n: number; met: number };

export type EngineModel = {
  global: Tally;
  globalRate: number;
  segments: Map<string, Tally>;
  // agency id -> segment key -> tally
  agencySegments: Map<string, Map<string, Tally>>;
  sla: { global: SlaTally; globalRate: number; agencies: Map<string, SlaTally> };
};

export function isRecovered(c: Pick<HistoricalCase, "status" | "overdueCents" | "paidCents">): boolean {
  return c.status === "closed" && c.paidCents >= RECOVERED_SHARE * c.overdueCents;
}

// (successes + alpha * prior) / (n + alpha)
export function smooth(successes: number, n: number, prior: number, alpha = ALPHA): number {
  return (successes + alpha * prior) / (n + alpha);
}

function add(map: Map<string, Tally>, key: string, recovered: boolean) {
  const tally = map.get(key) ?? { n: 0, recovered: 0 };
  tally.n += 1;
  if (recovered) tally.recovered += 1;
  map.set(key, tally);
}

export function buildModel(history: readonly HistoricalCase[], now: Date): EngineModel {
  const global: Tally = { n: 0, recovered: 0 };
  const segments = new Map<string, Tally>();
  const agencySegments = new Map<string, Map<string, Tally>>();
  const slaGlobal: SlaTally = { n: 0, met: 0 };
  const slaAgencies = new Map<string, SlaTally>();
  const windowStart = now.getTime() - SLA_WINDOW_DAYS * DAY_MS;

  for (const c of history) {
    const recovered = isRecovered(c);
    const { key } = segmentOf({
      amountCents: c.overdueCents,
      ageingDays: c.ageingDays,
      riskLevel: c.riskLevel,
    });
    global.n += 1;
    if (recovered) global.recovered += 1;
    add(segments, key, recovered);

    if (c.agencyId) {
      const own = agencySegments.get(c.agencyId) ?? new Map<string, Tally>();
      add(own, key, recovered);
      agencySegments.set(c.agencyId, own);

      const finished = c.finishedAt.getTime();
      if (finished >= windowStart && finished <= now.getTime()) {
        const tally = slaAgencies.get(c.agencyId) ?? { n: 0, met: 0 };
        tally.n += 1;
        if (!c.slaBreached) tally.met += 1;
        slaAgencies.set(c.agencyId, tally);
        slaGlobal.n += 1;
        if (!c.slaBreached) slaGlobal.met += 1;
      }
    }
  }

  return {
    global,
    globalRate: global.n > 0 ? global.recovered / global.n : NEUTRAL_RATE,
    segments,
    agencySegments,
    sla: {
      global: slaGlobal,
      globalRate: slaGlobal.n > 0 ? slaGlobal.met / slaGlobal.n : NEUTRAL_RATE,
      agencies: slaAgencies,
    },
  };
}

const EMPTY: Tally = { n: 0, recovered: 0 };

// p_base: the segment's recovery rate, smoothed toward the global rate.
export function segmentRate(model: EngineModel, key: string): number {
  const tally = model.segments.get(key) ?? EMPTY;
  return smooth(tally.recovered, tally.n, model.globalRate);
}

// R(a,s): the agency's rate in the segment, smoothed toward the segment rate.
export function agencySegmentRate(model: EngineModel, agencyId: string, key: string): number {
  const tally = model.agencySegments.get(agencyId)?.get(key) ?? EMPTY;
  return smooth(tally.recovered, tally.n, segmentRate(model, key));
}

// SLA(a): share of the agency's cases finished in the window without a
// breach, smoothed toward the overall share.
export function agencySlaRate(model: EngineModel, agencyId: string): number {
  const tally = model.sla.agencies.get(agencyId) ?? { n: 0, met: 0 };
  return smooth(tally.met, tally.n, model.sla.globalRate);
}
