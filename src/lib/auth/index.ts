// Transitional shim for API routes not yet moved to withAuth().
// Removed once the last route is migrated (Phase 1).
import { cookies } from "next/headers";
import { forbidden, unauthorized } from "@/server/errors";
import { SESSION_COOKIE } from "@/server/http/session-cookie";
import {
  getUserBySessionToken,
  type AuthUser,
} from "@/server/services/auth.service";

export type { AuthUser, UserRole } from "@/server/services/auth.service";

export async function requireAuth(): Promise<AuthUser> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  const user = token ? await getUserBySessionToken(token) : null;

  if (!user) {
    throw unauthorized();
  }

  return user;
}

export async function requireAdmin(): Promise<AuthUser> {
  const user = await requireAuth();

  if (user.role !== "admin") {
    throw forbidden("Forbidden: Admin access required");
  }

  return user;
}
