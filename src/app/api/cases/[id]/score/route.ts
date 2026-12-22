import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { parseParams } from "@/server/http/validate";
import { idParamsSchema } from "@/server/validation/common";
import { explainCaseScore } from "@/server/services/scoring.service";

type Params = { id: string };

// Why the case's recovery probability and priority are what they are.
// Anyone who can see the case; another tenant's case is 404.
export const GET = withAuth<Params>("any", async ({ params, user }) => {
  const { id } = parseParams(params, idParamsSchema);
  const score = await explainCaseScore(user, id);
  return NextResponse.json({ success: true, score });
});
