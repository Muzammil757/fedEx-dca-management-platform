import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE } from "@/server/http/session-cookie";

// Page guard. Runs on the Edge runtime, so it cannot query Postgres: it only
// checks that a session cookie is present. API routes validate the session
// itself (withAuth), and withAuth clears the cookie when the session is gone,
// so a stale cookie cannot cause a redirect loop.
export function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const hasSession = request.cookies.has(SESSION_COOKIE);

  if (pathname === "/login") {
    return hasSession
      ? NextResponse.redirect(new URL("/", request.url))
      : NextResponse.next();
  }

  if (!hasSession) {
    const loginUrl = new URL("/login", request.url);
    if (pathname !== "/") {
      loginUrl.searchParams.set("next", `${pathname}${search}`);
    }
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  // Pages only: skip API routes, Next internals and files with an extension
  // (favicon, /images/*.jpg and other public assets).
  matcher: ["/((?!api/|_next/|.*\\..*).*)"],
};
