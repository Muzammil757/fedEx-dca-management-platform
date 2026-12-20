import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { parseBody, parseParams } from "@/server/http/validate";
import { idParamsSchema } from "@/server/validation/common";
import { updateAgencyBodySchema } from "@/server/validation/dca-agencies";
import {
  deleteAgency,
  getAgency,
  updateAgency,
} from "@/server/services/dca-agencies.service";

type Params = { id: string };

// GET single DCA agency (enterprise: any agency; DCA: only its own, else 404)
export const GET = withAuth<Params>("any", async ({ params, user }) => {
  const { id } = parseParams(params, idParamsSchema);
  const agency = await getAgency(user, id);

  return NextResponse.json({
    success: true,
    agency,
  });
});

// UPDATE DCA agency (Admin only)
export const PATCH = withAuth<Params>(
  ["enterprise_admin"],
  async ({ request, params, user }) => {
    const { id } = parseParams(params, idParamsSchema);
    const input = await parseBody(request, updateAgencyBodySchema);
    const agency = await updateAgency(user, id, input);

    return NextResponse.json({
      success: true,
      agency,
      message: "DCA agency updated successfully",
    });
  }
);

// DELETE DCA agency (Admin only)
export const DELETE = withAuth<Params>(["enterprise_admin"], async ({ params, user }) => {
  const { id } = parseParams(params, idParamsSchema);
  await deleteAgency(user, id);

  return NextResponse.json({
    success: true,
    message: "DCA agency deleted successfully",
  });
});
