import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { parseBody, parseParams } from "@/server/http/validate";
import { idParamsSchema } from "@/server/validation/common";
import { slaExtensionBodySchema } from "@/server/validation/sla";
import { extendSla } from "@/server/services/sla.service";

type Params = { id: string };

// Add hours to the case's resolve window, with a reason (admin).
export const POST = withAuth<Params>(["enterprise_admin"], async ({ request, params, user }) => {
  const { id } = parseParams(params, idParamsSchema);
  const input = await parseBody(request, slaExtensionBodySchema);
  const updated = await extendSla(user, id, input);
  return NextResponse.json({ success: true, case: updated });
});
