import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { parseParams } from "@/server/http/validate";
import { idParamsSchema } from "@/server/validation/common";
import { getScorecard } from "@/server/services/scorecards.service";

type Params = { id: string };

// GET one agency's scorecard (admin: any agency; DCA manager: its own, else 404).
export const GET = withAuth<Params>(["enterprise_admin", "dca_manager"], async ({ params, user }) => {
  const { id } = parseParams(params, idParamsSchema);
  const scorecard = await getScorecard(user, id);
  return NextResponse.json({ success: true, scorecard });
});
