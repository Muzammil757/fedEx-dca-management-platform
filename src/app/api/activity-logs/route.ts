import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { parseQuery } from "@/server/http/validate";
import { listActivityLogsQuerySchema } from "@/server/validation/activity-logs";
import { listActivityLogs } from "@/server/services/activity-logs.service";

// GET activity logs, scoped to the caller (see activity-logs.service).
// Newest first; limit/offset paging; total counts every matching row.
export const GET = withAuth("any", async ({ request, user }) => {
  const filters = parseQuery(request, listActivityLogsQuerySchema);
  const { logs, total } = await listActivityLogs(user, filters);

  return NextResponse.json({
    success: true,
    logs,
    total,
    limit: filters.limit,
    offset: filters.offset,
  });
});
