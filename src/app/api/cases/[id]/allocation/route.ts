import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { parseParams } from "@/server/http/validate";
import { idParamsSchema } from "@/server/validation/common";
import { getAllocationDecisions } from "@/server/services/allocation.service";

type Params = { id: string };

// "Why this DCA?": the case's allocation decisions with every agency's
// scores, newest first, plus a live score preview for an open case. Admin
// only: the table shows every agency's rates and load.
export const GET = withAuth<Params>(["enterprise_admin"], async ({ params, user }) => {
  const { id } = parseParams(params, idParamsSchema);
  const { decisions, preview } = await getAllocationDecisions(user, id);
  return NextResponse.json({ success: true, decisions, preview });
});
