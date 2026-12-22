import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { recomputeEnterprise } from "@/server/services/scoring.service";

// Full recompute of the admin's enterprise: every open case's recovery
// probability and priority (admin only). Same service as
// npm run engine:recompute; records one audit row.
export const POST = withAuth(["enterprise_admin"], async ({ user }) => {
  const summary = await recomputeEnterprise(user.orgId, user);
  return NextResponse.json({ success: true, summary });
});
