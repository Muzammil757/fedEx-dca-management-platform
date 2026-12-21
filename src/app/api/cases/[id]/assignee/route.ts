import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { parseBody, parseParams } from "@/server/http/validate";
import { idParamsSchema } from "@/server/validation/common";
import { assignAgentBodySchema } from "@/server/validation/agents";
import { assignAgent } from "@/server/services/agents.service";

type Params = { id: string };

// A DCA manager assigns one of its agency's open cases to one of its agents
export const POST = withAuth<Params>(["dca_manager"], async ({ request, params, user }) => {
  const { id } = parseParams(params, idParamsSchema);
  const input = await parseBody(request, assignAgentBodySchema);
  const updatedCase = await assignAgent(user, id, input);
  return NextResponse.json({ success: true, case: updatedCase });
});
