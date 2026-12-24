import { NextResponse } from "next/server";
import { badRequest } from "@/server/errors";
import { withErrors } from "@/server/http/with-auth";
import { parseBody } from "@/server/http/validate";
import { authenticateApiKey } from "@/server/services/api-keys.service";
import { ingestCases } from "@/server/services/ingest.service";
import { INGEST_MAX_BYTES, ingestBodySchema } from "@/server/validation/ingest";

// Ingestion API for enterprise systems (no session: an API key).
//   Authorization: Bearer riq_…
//   { "accounts": [{ "external_account_id": "...", "customer_name": "...",
//     "original_amount": 1200, "overdue_amount": 1200, ... }] }
// Returns a summary and one result per account (created, updated,
// unchanged or rejected with reasons). README: "Ingestion API".
export const POST = withErrors(async ({ request }) => {
  const auth = await authenticateApiKey(request.headers.get("authorization"));
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > INGEST_MAX_BYTES) throw badRequest("The request body is larger than 1 MB");
  const { accounts } = await parseBody(request, ingestBodySchema);
  const result = await ingestCases(auth, accounts);
  return NextResponse.json({ success: true, ...result });
});
