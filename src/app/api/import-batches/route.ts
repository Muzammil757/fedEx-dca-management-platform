import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { listImports } from "@/server/services/import.service";

// The enterprise's import reports, newest first (admin only)
export const GET = withAuth(["enterprise_admin"], async ({ user }) => {
  const batches = await listImports(user);
  return NextResponse.json({ success: true, batches });
});
