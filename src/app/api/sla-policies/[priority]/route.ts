import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { parseBody, parseParams } from "@/server/http/validate";
import { priorityParamsSchema, updateSlaPolicyBodySchema } from "@/server/validation/sla";
import { updatePolicy } from "@/server/services/sla.service";

type Params = { priority: string };

// Edit the enterprise's SLA policy for one priority (admin).
export const PUT = withAuth<Params>(["enterprise_admin"], async ({ request, params, user }) => {
  const { priority } = parseParams(params, priorityParamsSchema);
  const input = await parseBody(request, updateSlaPolicyBodySchema);
  const policy = await updatePolicy(user, priority, input);
  return NextResponse.json({ success: true, policy });
});
