import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { runDailyJob } from "@/server/services/daily-job.service";

// Run the daily SLA and rules job now for the admin's enterprise (admin
// only). Same service as the cron route and npm run sla:run.
export const maxDuration = 300;

export const POST = withAuth(["enterprise_admin"], async ({ user }) => {
  const summary = await runDailyJob(user.orgId, { kind: "admin", admin: user });
  return NextResponse.json({ success: true, summary });
});
