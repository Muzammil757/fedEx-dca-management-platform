import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { parseBody, parseParams } from "@/server/http/validate";
import { idParamsSchema } from "@/server/validation/common";
import { changeStatusBodySchema } from "@/server/validation/cases";
import { changeCaseStatus } from "@/server/services/case-status.service";

type Params = { id: string };

// Change a case's status. The workflow (src/lib/workflow/case-workflow.ts)
// decides: 409 invalid_transition for a step that does not exist, 403 for a
// step the caller's role may not make, 400 when a required reason is missing.
export const POST = withAuth<Params>("any", async ({ request, params, user }) => {
  const { id } = parseParams(params, idParamsSchema);
  const input = await parseBody(request, changeStatusBodySchema);
  const updatedCase = await changeCaseStatus(user, id, input);

  return NextResponse.json({
    success: true,
    case: updatedCase,
  });
});
