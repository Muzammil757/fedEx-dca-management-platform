import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { parseQuery } from "@/server/http/validate";
import { listArchive } from "@/server/services/archive.service";
import { listArchiveQuerySchema } from "@/server/validation/archive";

// Closed (archived) cases the caller may see, newest first, one page at a
// time (?page=1&pageSize=10).
export const GET = withAuth("any", async ({ request, user }) => {
  const query = parseQuery(request, listArchiveQuerySchema);
  const page = await listArchive(user, query);
  return NextResponse.json({ success: true, ...page });
});
