import type { NextRequest } from "next/server";
import { forbidden, toErrorResponse, unauthorized } from "@/server/errors";
import {
  getUserBySessionToken,
  type AuthUser,
  type UserRole,
} from "@/server/services/auth.service";
import { SESSION_COOKIE } from "./session-cookie";

type RouteContext<P> = { params: Promise<P> };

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
    const user = await requireUser(request);

    if (roles !== "any" && !roles.includes(user.role)) {
      const label = roles.join(" or ");
      throw forbidden(
        `Forbidden: ${label.charAt(0).toUpperCase()}${label.slice(1)} access required`
      );
    }

    return handler({ request, params, user });
  });
}

export async function requireUser(request: NextRequest): Promise<AuthUser> {
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  const user = token ? await getUserBySessionToken(token) : null;

  if (!user) {
    throw unauthorized();
  }

  return user;
}
