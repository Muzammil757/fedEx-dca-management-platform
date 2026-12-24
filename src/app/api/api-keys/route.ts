import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { parseBody } from "@/server/http/validate";
import { createApiKey, listEnterpriseApiKeys } from "@/server/services/api-keys.service";
import { createApiKeyBodySchema } from "@/server/validation/api-keys";

// The enterprise's ingestion API keys (admin). The list never holds a key.
export const GET = withAuth(["enterprise_admin"], async ({ user }) => {
  const apiKeys = await listEnterpriseApiKeys(user);
  return NextResponse.json({ success: true, apiKeys });
});

// Creates a key; the response is the only time the key itself is sent.
export const POST = withAuth(["enterprise_admin"], async ({ request, user }) => {
  const input = await parseBody(request, createApiKeyBodySchema);
  const result = await createApiKey(user, input);
  return NextResponse.json({ success: true, ...result }, { status: 201 });
});
