// Best-fit DCA and batch allocation (docs/PLAN.md 5.3 and 5.4):
//   fit = 0.45 · R(a,s) + 0.25 · SLA(a) + 0.15 · specMatch + 0.15 · (1 − load / capacity)
// Only active agencies under their case cap are eligible. Highest fit wins;
// ties go to the lower load, then the lower agency id.
import {
  agencySegmentRate,
  agencySlaRate,
  type EngineModel,
} from "./model";

export const FIT_WEIGHTS = {
  recovery: 0.45,
  sla: 0.25,
  specialization: 0.15,
  capacity: 0.15,
} as const;

// Fits closer than this count as a tie.
const FIT_EPSILON = 1e-9;

export type CustomerSegment = "consumer" | "commercial";

export type AgencyInput = {
  id: string;
  name: string;
  // 'active' | 'paused' | 'flagged' | 'terminated'
  status: string;
  maxActiveCases: number;
  // Open cases the agency holds now.
  load: number;
  specializations: readonly CustomerSegment[];
};

export type AllocationCase = {
  id: string;
  caseNumber: string;
  priorityScore: number | null;
  segmentKey: string;
  customerSegment: CustomerSegment;
};

export type IneligibleReason = "not_active" | "at_capacity";

// One row of the score table stored in allocation_decisions.scores.
export type AgencyScore = {
  agencyId: string;
  agencyName: string;
  status: string;
  load: number;
  capacity: number;
  eligible: boolean;
  ineligibleReason: IneligibleReason | null;
  recoveryRate: number;
  slaCompliance: number;
  specializationMatch: 0 | 1;
  capacityHeadroom: number;
  fit: number;
};

export type AllocationResult = {
  caseId: string;
  chosenAgencyId: string | null;
  scores: AgencyScore[];
  // Why no agency was chosen; null when one was.
  reason: string | null;
};

const round4 = (value: number) => Number(value.toFixed(4));

function ineligibleReason(agency: AgencyInput): IneligibleReason | null {
  if (agency.status !== "active") return "not_active";
  if (agency.load >= agency.maxActiveCases) return "at_capacity";
  return null;
}

// Best first: eligible before ineligible, then fit, load and id.
function compareScores(a: AgencyScore, b: AgencyScore): number {
  if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
  if (Math.abs(a.fit - b.fit) > FIT_EPSILON) return b.fit - a.fit;
  if (a.load !== b.load) return a.load - b.load;
  return a.agencyId < b.agencyId ? -1 : a.agencyId > b.agencyId ? 1 : 0;
}

// The full score table for one case, best first. Ineligible agencies are
// scored too, so the audit shows every agency next to the choice.
export function scoreAgencies(
  model: EngineModel,
  c: Pick<AllocationCase, "segmentKey" | "customerSegment">,
  agencies: readonly AgencyInput[]
): AgencyScore[] {
  return agencies
    .map((agency): AgencyScore => {
      const recoveryRate = agencySegmentRate(model, agency.id, c.segmentKey);
      const slaCompliance = agencySlaRate(model, agency.id);
      const specializationMatch = agency.specializations.includes(c.customerSegment) ? 1 : 0;
      const capacityHeadroom =
        agency.maxActiveCases > 0
          ? Math.min(1, Math.max(0, 1 - agency.load / agency.maxActiveCases))
          : 0;
      const fit =
        FIT_WEIGHTS.recovery * recoveryRate +
        FIT_WEIGHTS.sla * slaCompliance +
        FIT_WEIGHTS.specialization * specializationMatch +
        FIT_WEIGHTS.capacity * capacityHeadroom;
      const reason = ineligibleReason(agency);
      return {
        agencyId: agency.id,
        agencyName: agency.name,
        status: agency.status,
        load: agency.load,
        capacity: agency.maxActiveCases,
        eligible: reason === null,
        ineligibleReason: reason,
        recoveryRate: round4(recoveryRate),
        slaCompliance: round4(slaCompliance),
        specializationMatch,
        capacityHeadroom: round4(capacityHeadroom),
        fit: round4(fit),
      };
    })
    .sort(compareScores);
}

export function pickAgency(scores: readonly AgencyScore[]): AgencyScore | null {
  const best = [...scores].sort(compareScores)[0];
  return best?.eligible ? best : null;
}

// Why a case could not be allocated, from its score table.
export function noAgencyReason(scores: readonly AgencyScore[]): string {
  if (scores.length === 0) return "No DCA agency exists";
  const inactive = scores.filter((s) => s.ineligibleReason === "not_active").length;
  const full = scores.filter((s) => s.ineligibleReason === "at_capacity").length;
  const parts = [
    inactive > 0 && `${inactive} not active`,
    full > 0 && `${full} at their case cap`,
  ].filter(Boolean);
  return `No eligible agency: ${parts.join(", ")}`;
}

export function allocateOne(
  model: EngineModel,
  c: AllocationCase,
  agencies: readonly AgencyInput[]
): AllocationResult {
  const scores = scoreAgencies(model, c, agencies);
  const best = pickAgency(scores);
  return {
    caseId: c.id,
    chosenAgencyId: best?.agencyId ?? null,
    scores,
    reason: best ? null : noAgencyReason(scores),
  };
}

// Highest priority first (cases without a score last), then case number.
export function allocationOrder(cases: readonly AllocationCase[]): AllocationCase[] {
  return [...cases].sort((a, b) => {
    const pa = a.priorityScore ?? -1;
    const pb = b.priorityScore ?? -1;
    if (pa !== pb) return pb - pa;
    return a.caseNumber < b.caseNumber ? -1 : a.caseNumber > b.caseNumber ? 1 : 0;
  });
}

// Assigns the cases one by one in priority order; each choice raises that
// agency's load before the next case is scored. Inputs are not modified.
export function allocateBatch(
  model: EngineModel,
  cases: readonly AllocationCase[],
  agencies: readonly AgencyInput[]
): AllocationResult[] {
  const working = agencies.map((a) => ({ ...a }));
  return allocationOrder(cases).map((c) => {
    const result = allocateOne(model, c, working);
    if (result.chosenAgencyId) {
      working.find((a) => a.id === result.chosenAgencyId)!.load += 1;
    }
    return result;
  });
}
