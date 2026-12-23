import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { markAllNotificationsRead } from "@/server/services/notifications.service";

// Marks all of the caller's notifications as read.
export const POST = withAuth("any", async ({ user }) => {
  const result = await markAllNotificationsRead(user);
  return NextResponse.json({ success: true, ...result });
});
