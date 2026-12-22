// The daily SLA and rules job from a script (npm run sla:run), with no admin
// session: the same service as GET /api/cron/daily, run directly against
// the database. Connection as in run-recompute.ts: DIRECT_URL, else
// DATABASE_URL, set before the service (and src/lib/db) is imported.
import type { DailyRunSummary } from "@/server/services/daily-job.service";

export async function runSlaJobFromScript(): Promise<{ summaries: DailyRunSummary[]; lines: string[] }> {
  const url = process.env.DIRECT_URL || process.env.DATABASE_URL;
  if (!url) {
    throw new Error("Set DIRECT_URL or DATABASE_URL (in .env.local or the environment)");
  }
  process.env.DATABASE_URL = url;
  const { runDailyJobForAll, describeRun } = await import("@/server/services/daily-job.service");
  const summaries = await runDailyJobForAll({ kind: "script" });
  return { summaries, lines: summaries.flatMap(describeRun) };
}
