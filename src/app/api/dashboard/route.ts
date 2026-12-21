import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { getDashboard } from "@/server/services/dashboard.service";

// GET dashboard figures over the cases and agencies the caller may see
export const GET = withAuth("any", async ({ user }) => {
  const dashboard = await getDashboard(user);

  return NextResponse.json({
    success: true,
    dashboard,
  });
});
