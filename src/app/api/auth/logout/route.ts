import { NextResponse } from "next/server";
import { withErrors } from "@/server/http/with-auth";
import { SESSION_COOKIE } from "@/server/http/session-cookie";
import { ROLE_COOKIE } from "@/server/http/role-cookie";
import { logout } from "@/server/services/auth.service";

export const POST = withErrors(async ({ request }) => {
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (token) {
    await logout(token);
  }

  const response = NextResponse.json({
    success: true,
    message: "Logged out successfully",
  });
  response.cookies.delete(SESSION_COOKIE);
  response.cookies.delete(ROLE_COOKIE);
  return response;
});
