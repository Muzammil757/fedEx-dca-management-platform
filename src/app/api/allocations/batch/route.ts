import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { parseBody } from "@/server/http/validate";
import { batchAllocateBodySchema } from "@/server/validation/allocation";
import { batchAllocate } from "@/server/services/allocation.service";

// Auto-allocate every unassigned case of the admin's enterprise ({}), or
// only the given ones ({ caseIds }), in one transaction. Admin only.
export const POST = withAuth(["enterprise_admin"], async ({ request, user }) => {
  const input = await parseBody(request, batchAllocateBodySchema);
  const report = await batchAllocate(user, input);
  return NextResponse.json({ success: true, ...report });
});
