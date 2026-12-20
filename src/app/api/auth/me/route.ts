import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";

export const GET = withAuth("any", async ({ user }) => {
  return NextResponse.json({
    success: true,
    user,
  });
});
