import { NextResponse } from "next/server";
import { unauthorized } from "@/server/errors";
import { withErrors } from "@/server/http/with-auth";
import { parseBody } from "@/server/http/validate";
import { SESSION_COOKIE } from "@/server/http/session-cookie";
import { ROLE_COOKIE, signRoleCookie } from "@/server/http/role-cookie";
import { loginBodySchema } from "@/server/validation/auth";
import { login } from "@/server/services/auth.service";

export const POST = withErrors(async ({ request }) => {
  const { email, password, role } = await parseBody(request, loginBodySchema);

  // Get client info for logging
  const ipAddress =
    request.headers.get("x-forwarded-for")?.split(",")[0] ||
    request.headers.get("x-real-ip") ||
    "unknown";
  const userAgent = request.headers.get("user-agent") || "unknown";

  // A role mismatch throws 403 role_mismatch before any session is made.
  const session = await login(email, password, ipAddress, userAgent, role);
  if (!session) {
    throw unauthorized("Invalid email or password");
  }

  const response = NextResponse.json({
    success: true,
    user: session.user,
    message: "Login successful",
  });
  const cookieOptions = {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    expires: session.expiresAt,
    path: "/",
  };
  response.cookies.set(SESSION_COOKIE, session.token, cookieOptions);
  // Signed role for the page guard in middleware.ts; expires with the session.
  response.cookies.set(
    ROLE_COOKIE,
    await signRoleCookie({
      userId: session.user.id,
      role: session.user.role,
      expiresAt: session.expiresAt,
    }),
    cookieOptions
  );
  return response;
});
