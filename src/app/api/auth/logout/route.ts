import { NextResponse } from "next/server";
import { toErrorResponse } from "@/server/errors";
import { withErrors } from "@/server/http/with-auth";
import { SESSION_COOKIE } from "@/server/http/session-cookie";
import { ROLE_COOKIE } from "@/server/http/role-cookie";
import { logout } from "@/server/services/auth.service";

// Always clears both cookies, so "Sign out" works even when the database
// call fails; the error is still reported (500) in that case.
export const POST = withErrors(async ({ request }) => {
  const token = request.cookies.get(SESSION_COOKIE)?.value;

  let response: NextResponse;
  try {
    if (token) {
      await logout(token);
    }
    response = NextResponse.json({
      success: true,
      message: "Logged out successfully",
    });
  } catch (error) {
    response = toErrorResponse(error);
  }

  response.cookies.delete(SESSION_COOKIE);
  response.cookies.delete(ROLE_COOKIE);
  return response;
});
