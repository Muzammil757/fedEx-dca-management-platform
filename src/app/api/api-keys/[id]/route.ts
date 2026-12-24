import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { parseParams } from "@/server/http/validate";
import { revokeApiKey } from "@/server/services/api-keys.service";
import { idParamsSchema } from "@/server/validation/common";

type Params = { id: string };

// Revokes one of the enterprise's API keys (admin). The row is kept, marked
// revoked, so the audit trail and import history still name it.
export const DELETE = withAuth<Params>(["enterprise_admin"], async ({ params, user }) => {
  const { id } = parseParams(params, idParamsSchema);
  const apiKey = await revokeApiKey(user, id);
  return NextResponse.json({ success: true, apiKey });
});
