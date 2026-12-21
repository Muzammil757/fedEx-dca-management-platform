import { NextResponse, type NextRequest } from "next/server";
import { canOpenPage, FALLBACK_PAGE } from "@/lib/auth/page-access";
import { SESSION_COOKIE } from "@/server/http/session-cookie";
import { ROLE_COOKIE, verifyRoleCookie } from "@/server/http/role-cookie";

// Page guard. Runs on the Edge runtime, so it cannot query Postgres: it
// checks the session cookie is present and reads the role from the
// HMAC-signed role cookie (role-cookie.ts), then applies page-access.ts.
// API routes validate the session itself (withAuth), and withAuth clears
// both cookies when the session is gone, so a stale cookie cannot cause a
// redirect loop.
function clearAuthCookies(response: NextResponse) {
  response.cookies.delete(SESSION_COOKIE);
  response.cookies.delete(ROLE_COOKIE);
  return response;
}

export async function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const hasSession = request.cookies.has(SESSION_COOKIE);
  const roleCookie = request.cookies.get(ROLE_COOKIE)?.value;
  const claims =
    hasSession && roleCookie ? await verifyRoleCookie(roleCookie) : null;
  const hasStaleCookies = !claims && (hasSession || roleCookie !== undefined);

  if (pathname === "/login") {
    if (claims) {
      return NextResponse.redirect(new URL("/", request.url));
    }
    // A session without a valid role cookie (missing, tampered, expired)
    // counts as signed out.
    return hasStaleCookies
      ? clearAuthCookies(NextResponse.next())
      : NextResponse.next();
  }

  if (!claims) {
    const loginUrl = new URL("/login", request.url);
    if (pathname !== "/") {
      loginUrl.searchParams.set("next", `${pathname}${search}`);
    }
    return clearAuthCookies(NextResponse.redirect(loginUrl));
  }

  if (!canOpenPage(claims.role, pathname)) {
    return NextResponse.redirect(new URL(FALLBACK_PAGE, request.url));
  }

  return NextResponse.next();
}

export const config = {
  // Pages only: skip API routes, Next internals and files with an extension
  // (favicon, /images/*.jpg and other public assets).
  matcher: ["/((?!api/|_next/|.*\\..*).*)"],
};
