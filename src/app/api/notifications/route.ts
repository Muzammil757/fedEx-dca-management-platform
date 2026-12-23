import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { parseQuery } from "@/server/http/validate";
import { listNotificationsQuerySchema } from "@/server/validation/notifications";
import { listMyNotifications } from "@/server/services/notifications.service";

// The caller's own notifications (the bell) with the unread count.
export const GET = withAuth("any", async ({ request, user }) => {
  const query = parseQuery(request, listNotificationsQuerySchema);
  const result = await listMyNotifications(user, query);
  return NextResponse.json({ success: true, ...result });
});
