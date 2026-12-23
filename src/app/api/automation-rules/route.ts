import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { parseBody } from "@/server/http/validate";
import { createRuleBodySchema } from "@/server/validation/automation-rules";
import { createRule, listRules } from "@/server/services/automation-rules.service";

// The enterprise's automation rules (admin).
export const GET = withAuth(["enterprise_admin"], async ({ user }) => {
  const result = await listRules(user);
  return NextResponse.json({ success: true, ...result });
});

export const POST = withAuth(["enterprise_admin"], async ({ request, user }) => {
  const input = await parseBody(request, createRuleBodySchema);
  const rule = await createRule(user, input);
  return NextResponse.json({ success: true, rule }, { status: 201 });
});
