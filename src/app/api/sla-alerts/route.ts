import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { parseQuery } from "@/server/http/validate";
import { listSlaAlertsQuerySchema } from "@/server/validation/sla";
import { listAlerts } from "@/server/services/sla.service";

// SLA alerts on the cases the caller may see, newest first.
export const GET = withAuth("any", async ({ request, user }) => {
  const query = parseQuery(request, listSlaAlertsQuerySchema);
  const alerts = await listAlerts(user, query);
  return NextResponse.json({ success: true, alerts });
});
