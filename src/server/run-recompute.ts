// Full engine recompute from a script (npm run engine:recompute, and the end
// of npm run db:seed-demo), with no admin session: the same service as
// POST /api/engine/recompute, run directly against the database.
//
// The connection is DIRECT_URL, else DATABASE_URL (from .env.local or the
// environment). The service is imported only after that is set, because
// src/lib/db reads DATABASE_URL when it is first imported.
import type { RecomputeSummary } from "@/server/services/scoring.service";

export async function runRecomputeFromScript(): Promise<RecomputeSummary[]> {
  const url = process.env.DIRECT_URL || process.env.DATABASE_URL;
  if (!url) {
    throw new Error("Set DIRECT_URL or DATABASE_URL (in .env.local or the environment)");
  }
  process.env.DATABASE_URL = url;
  const { recomputeAllEnterprises } = await import("@/server/services/scoring.service");
  return recomputeAllEnterprises();
}

export function describeSummary(summary: RecomputeSummary): string {
  return (
    `enterprise ${summary.enterpriseOrgId}: ${summary.openCases} open case(s) scored from ` +
    `${summary.trainingCases} final case(s); ${summary.probabilitiesChanged} probability and ` +
    `${summary.ranksChanged} priority change(s)`
  );
}
