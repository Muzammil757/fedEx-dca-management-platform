import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { parseParams } from "@/server/http/validate";
import { idParamsSchema } from "@/server/validation/common";
import { getTimeline } from "@/server/services/case-activity.service";

type Params = { id: string };

// The case's events, notes, contacts and payments, newest first
export const GET = withAuth<Params>("any", async ({ params, user }) => {
  const { id } = parseParams(params, idParamsSchema);
  const items = await getTimeline(user, id);
  return NextResponse.json({ success: true, items });
});
