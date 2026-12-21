import type { NextRequest } from "next/server";
import { forbidden, toErrorResponse, unauthorized } from "@/server/errors";
import {
  getUserBySessionToken,
  type AuthUser,
  type UserRole,
} from "@/server/services/auth.service";
import { ROLE_COOKIE } from "./role-cookie";
import { SESSION_COOKIE } from "./session-cookie";

type RouteContext<P> = { params: Promise<P> };

// Wording for 403 messages.
const ROLE_LABELS: Record<UserRole, string> = {
  enterprise_admin: "Admin",
  dca_manager: "DCA manager",
  dca_agent: "DCA agent",
};

type PublicHandler<P> = (ctx: {
  request: NextRequest;
  params: P;
}) => Promise<Response>;

type AuthedHandler<P> = (ctx: {
  request: NextRequest;
  params: P;
  user: AuthUser;
}) => Promise<Response>;

// ============================================
// withErrors: public routes (login, logout)
// ============================================
export function withErrors<P = Record<string, never>>(
  handler: PublicHandler<P>
) {
  return async (request: NextRequest, context: RouteContext<P>) => {
    try {
      return await handler({ request, params: await context.params });
    } catch (error) {
      return toErrorResponse(error);
    }
  };
}

// ============================================
// withAuth: resolves the session user and checks the role.
// roles = "any" allows every signed-in user.
// ============================================
export function withAuth<P = Record<string, never>>(
  roles: readonly UserRole[] | "any",
  handler: AuthedHandler<P>
) {
  return withErrors<P>(async ({ request, params }) => {
    const token = request.cookies.get(SESSION_COOKIE)?.value;
    const user = token ? await getUserBySessionToken(token) : null;

    if (!user) {
      // Drop the cookies of a session that is expired or revoked, so
      // middleware.ts stops treating the browser as signed in.
      const response = toErrorResponse(unauthorized());
      if (token) {
        response.cookies.delete(SESSION_COOKIE);
        response.cookies.delete(ROLE_COOKIE);
      }
      return response;
    }

    if (roles !== "any" && !roles.includes(user.role)) {
      const label = roles.map((role) => ROLE_LABELS[role]).join(" or ");
      throw forbidden(`Forbidden: ${label} access required`);
    }

    return handler({ request, params, user });
  });
}
