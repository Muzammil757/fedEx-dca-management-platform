import { withAuth } from "@/server/http/with-auth";
import { parseQuery } from "@/server/http/validate";
import { exportActivityLogsQuerySchema } from "@/server/validation/activity-logs";
import { exportActivityLogs } from "@/server/services/activity-logs.service";

// GET the filtered audit log as CSV (admin only; at most 10,000 rows; the
// export itself is audited).
export const GET = withAuth(["enterprise_admin"], async ({ request, user }) => {
  const filters = parseQuery(request, exportActivityLogsQuerySchema);
  const { csv, filename } = await exportActivityLogs(user, filters);
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
});
