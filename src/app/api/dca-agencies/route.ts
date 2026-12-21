import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { parseBody } from "@/server/http/validate";
import { createAgencyBodySchema } from "@/server/validation/dca-agencies";
import {
  createAgency,
  listAgencies,
} from "@/server/services/dca-agencies.service";

// GET agencies: enterprise users see all, DCA users only their own
export const GET = withAuth("any", async ({ user }) => {
  const agencies = await listAgencies(user);

  return NextResponse.json({
    success: true,
    agencies,
  });
});

// CREATE new DCA agency (Admin only)
export const POST = withAuth(["enterprise_admin"], async ({ request, user }) => {
  const input = await parseBody(request, createAgencyBodySchema);
  const agency = await createAgency(user, input);

  return NextResponse.json(
    {
      success: true,
      agency,
      message: "DCA agency created successfully",
    },
    { status: 201 }
  );
});
