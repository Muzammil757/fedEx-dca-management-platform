import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { listScorecards } from "@/server/services/scorecards.service";

// GET DCA scorecards: admin, every agency; DCA manager, its own.
export const GET = withAuth(["enterprise_admin", "dca_manager"], async ({ user }) => {
  const scorecards = await listScorecards(user);
  return NextResponse.json({ success: true, scorecards });
});
