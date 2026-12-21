import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { parseBody, parseParams } from "@/server/http/validate";
import { idParamsSchema } from "@/server/validation/common";
import { updateCaseBodySchema } from "@/server/validation/cases";
import {
  deleteCase,
  getCase,
  updateCase,
} from "@/server/services/cases.service";

type Params = { id: string };

// GET single case
export const GET = withAuth<Params>("any", async ({ params, user }) => {
  const { id } = parseParams(params, idParamsSchema);
  const caseData = await getCase(user, id);

  return NextResponse.json({
    success: true,
    case: caseData,
  });
});

// UPDATE case
export const PATCH = withAuth<Params>(
  "any",
  async ({ request, params, user }) => {
    const { id } = parseParams(params, idParamsSchema);
    const input = await parseBody(request, updateCaseBodySchema);
    const updatedCase = await updateCase(user, id, input);

    return NextResponse.json({
      success: true,
      case: updatedCase,
      message: "Case updated successfully",
    });
  }
);

// DELETE case (Admin only)
export const DELETE = withAuth<Params>(["enterprise_admin"], async ({ params, user }) => {
  const { id } = parseParams(params, idParamsSchema);
  await deleteCase(user, id);

  return NextResponse.json({
    success: true,
    message: "Case deleted successfully",
  });
});
