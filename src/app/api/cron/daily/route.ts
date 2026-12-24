import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { withErrors } from "@/server/http/with-auth";
import { unauthorized } from "@/server/errors";
import { runDailyJobForAll } from "@/server/services/daily-job.service";
import { resetDemoDataOnSchedule } from "@/server/services/demo-reset.service";

// Vercel Cron (vercel.json): the daily SLA and rules job for every
// enterprise, then the demo reset (v1.0.1), so the public demo starts each
// day from its seeded state. The reset runs only where DEMO_PASSWORD is set
// (the demo deployment); elsewhere the response says it was skipped. Both
// steps take locks, so a repeated or overlapping call ends on the seeded
// state too. Vercel sends "Authorization: Bearer <CRON_SECRET>"; without
// CRON_SECRET set, the route refuses every call.
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function authorised(header: string | null): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || !header) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const given = Buffer.from(header);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export const GET = withErrors(async ({ request }) => {
  if (!authorised(request.headers.get("authorization"))) throw unauthorized("Unauthorized");
  const startedAt = Date.now();
  const summaries = await runDailyJobForAll({ kind: "cron" });
  const demoReset = process.env.DEMO_PASSWORD
    ? await resetDemoDataOnSchedule()
    : { skipped: "DEMO_PASSWORD is not set, so this deployment is not the demo" };
  const seconds = Math.round((Date.now() - startedAt) / 100) / 10;
  return NextResponse.json({ success: true, summaries, demoReset, seconds });
});
