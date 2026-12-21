import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { parseBody, parseParams } from "@/server/http/validate";
import { idParamsSchema } from "@/server/validation/common";
import { createContactBodySchema } from "@/server/validation/case-activity";
import { listContacts, logContact } from "@/server/services/case-activity.service";

type Params = { id: string };

// A case's contact attempts
export const GET = withAuth<Params>("any", async ({ params, user }) => {
  const { id } = parseParams(params, idParamsSchema);
  const contacts = await listContacts(user, id);
  return NextResponse.json({ success: true, contacts });
});

// Log a contact attempt (the case's agency, open cases only)
export const POST = withAuth<Params>(
  ["dca_manager", "dca_agent"],
  async ({ request, params, user }) => {
    const { id } = parseParams(params, idParamsSchema);
    const input = await parseBody(request, createContactBodySchema);
    const result = await logContact(user, id, input);
    return NextResponse.json({ success: true, ...result }, { status: 201 });
  }
);
