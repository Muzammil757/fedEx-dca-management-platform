import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { resetDemoData } from "@/server/services/demo-reset.service";

// The reset re-seeds a few hundred cases in one transaction.
export const maxDuration = 60;

// Restores the demo enterprise to its seeded state (admin). No body.
export const POST = withAuth(["enterprise_admin"], async ({ user }) => {
  const result = await resetDemoData(user);
  return NextResponse.json({ success: true, result });
});
