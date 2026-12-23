import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { withErrors } from "@/server/http/with-auth";
import { unauthorized } from "@/server/errors";
import { runDailyJobForAll } from "@/server/services/daily-job.service";

// Vercel Cron (vercel.json): the daily SLA and rules job for every
// enterprise. Vercel sends "Authorization: Bearer <CRON_SECRET>"; without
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
  const summaries = await runDailyJobForAll({ kind: "cron" });
  return NextResponse.json({ success: true, summaries });
});
