import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { parseBody, parseParams } from "@/server/http/validate";
import { idParamsSchema } from "@/server/validation/common";
import { updateRuleBodySchema } from "@/server/validation/automation-rules";
import { deleteRule, updateRule } from "@/server/services/automation-rules.service";

type Params = { id: string };

// Edit (or activate / deactivate) one of the enterprise's rules (admin).
export const PATCH = withAuth<Params>(["enterprise_admin"], async ({ request, params, user }) => {
  const { id } = parseParams(params, idParamsSchema);
  const input = await parseBody(request, updateRuleBodySchema);
  const rule = await updateRule(user, id, input);
  return NextResponse.json({ success: true, rule });
});

export const DELETE = withAuth<Params>(["enterprise_admin"], async ({ params, user }) => {
  const { id } = parseParams(params, idParamsSchema);
  await deleteRule(user, id);
  return NextResponse.json({ success: true });
});
