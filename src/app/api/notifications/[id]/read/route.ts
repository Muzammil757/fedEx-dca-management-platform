import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { parseParams } from "@/server/http/validate";
import { idParamsSchema } from "@/server/validation/common";
import { markNotificationRead } from "@/server/services/notifications.service";

type Params = { id: string };

// Marks one of the caller's notifications as read; another user's is 404.
export const POST = withAuth<Params>("any", async ({ params, user }) => {
  const { id } = parseParams(params, idParamsSchema);
  const result = await markNotificationRead(user, id);
  return NextResponse.json({ success: true, ...result });
});
