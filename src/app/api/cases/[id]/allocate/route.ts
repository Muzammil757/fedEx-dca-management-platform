import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { parseBody, parseParams } from "@/server/http/validate";
import { idParamsSchema } from "@/server/validation/common";
import { allocateBodySchema } from "@/server/validation/allocation";
import { allocateCase } from "@/server/services/allocation.service";

type Params = { id: string };

// Allocate a case to an agency (admin only). Body:
//   { mode: "auto" }                                unassigned cases only
//   { mode: "override", agencyId, reason }          any open case
//   { mode: "unassign", reason }                    allocated cases only
// 200 with allocated: false and a reason when no agency is eligible.
export const POST = withAuth<Params>(["enterprise_admin"], async ({ request, params, user }) => {
  const { id } = parseParams(params, idParamsSchema);
  const input = await parseBody(request, allocateBodySchema);
  const result = await allocateCase(user, id, input);
  return NextResponse.json({ success: true, ...result });
});
