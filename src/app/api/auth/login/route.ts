import { NextResponse } from "next/server";
import { unauthorized } from "@/server/errors";
import { withErrors } from "@/server/http/with-auth";
import { parseBody } from "@/server/http/validate";
import { SESSION_COOKIE } from "@/server/http/session-cookie";
import { loginBodySchema } from "@/server/validation/auth";
import { login } from "@/server/services/auth.service";

export const POST = withErrors(async ({ request }) => {
  const { email, password } = await parseBody(request, loginBodySchema);

  // Get client info for logging
  const ipAddress =
    request.headers.get("x-forwarded-for")?.split(",")[0] ||
    request.headers.get("x-real-ip") ||
    "unknown";
  const userAgent = request.headers.get("user-agent") || "unknown";

  const session = await login(email, password, ipAddress, userAgent);
  if (!session) {
    throw unauthorized("Invalid email or password");
  }

  const response = NextResponse.json({
    success: true,
    user: session.user,
    message: "Login successful",
  });
  response.cookies.set(SESSION_COOKIE, session.token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    expires: session.expiresAt,
    path: "/",
  });
  return response;
});
