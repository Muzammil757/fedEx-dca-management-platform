import bcrypt from "bcryptjs";
import { db } from "@/lib/db";
import { roleMismatchMessage } from "@/lib/auth/login-roles";
import { roleMismatch } from "@/server/errors";
import type {
  DcaAgency,
  Organization,
  OrgType,
  User,
  UserRole,
} from "@/lib/db/schema";
import {
  findUserByEmail,
  updateLastLogin,
} from "@/server/repositories/users.repository";
import {
  createSession,
  deleteSession,
  findSessionWithUser,
  findValidSessionWithUser,
} from "@/server/repositories/sessions.repository";
import { recordActivity } from "./audit.service";

// ============================================
// TYPES
// ============================================
export type { UserRole };

export const DCA_ROLES = ["dca_manager", "dca_agent"] as const satisfies readonly UserRole[];

export type AuthUser = {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  phone: string | null;
  orgId: string;
  orgType: OrgType;
  // The DCA agency of the user's org; null for enterprise users.
  agencyId: string | null;
};

export function isDcaUser(user: Pick<AuthUser, "role">): boolean {
  return user.role === "dca_manager" || user.role === "dca_agent";
}

export type Session = {
  user: AuthUser;
  token: string;
  expiresAt: Date;
};

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

// ============================================
// HELPERS
// ============================================
function generateToken(): string {
  return `${crypto.randomUUID()}-${crypto.randomUUID()}-${Date.now()}`;
}

export function toAuthUser(
  user: User & { org: Organization & { dcaAgency: DcaAgency | null } }
): AuthUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    phone: user.phone,
    orgId: user.orgId,
    orgType: user.org.type,
    agencyId: user.org.dcaAgency?.id ?? null,
  };
}

// ============================================
// LOGIN
// Returns null for unknown email, inactive user or wrong password.
// ============================================
export async function login(
  email: string,
  password: string,
  ipAddress?: string,
  userAgent?: string,
  // The selected sign-in tab: checked only after the password, so a wrong
  // password never reveals the account's role.
  expectedRole?: UserRole
): Promise<Session | null> {
  const user = await findUserByEmail(email.toLowerCase());
  if (!user || !user.isActive) {
    return null;
  }

  const isValidPassword = await bcrypt.compare(password, user.passwordHash);
  if (!isValidPassword) {
    return null;
  }
  if (expectedRole && user.role !== expectedRole) {
    throw roleMismatch(roleMismatchMessage(user.role));
  }

  const authUser = toAuthUser(user);
  const token = generateToken();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);

  await db.transaction(async (tx) => {
    await createSession(
      { userId: user.id, token, expiresAt, ipAddress, userAgent },
      tx
    );
    await updateLastLogin(user.id, now, tx);
    await recordActivity(
      {
        user: authUser,
        action: "login",
        entityType: "user",
        entityId: user.id,
        entityName: user.name,
        description: `User ${user.name} logged in`,
        ipAddress,
        userAgent,
      },
      tx
    );
  });

  return { user: authUser, token, expiresAt };
}

// ============================================
// LOGOUT
// ============================================
export async function logout(token: string): Promise<void> {
  const session = await findSessionWithUser(token);

  await db.transaction(async (tx) => {
    await deleteSession(token, tx);

    if (session?.user) {
      await recordActivity(
        {
          user: toAuthUser(session.user),
          action: "logout",
          entityType: "user",
          entityId: session.user.id,
          entityName: session.user.name,
          description: `User ${session.user.name} logged out`,
        },
        tx
      );
    }
  });
}

// ============================================
// SESSION LOOKUP
// Null when the token is unknown, expired, or its user is inactive.
// ============================================
export async function getUserBySessionToken(
  token: string
): Promise<AuthUser | null> {
  const session = await findValidSessionWithUser(token);

  if (!session?.user || !session.user.isActive) {
    return null;
  }

  return toAuthUser(session.user);
}
