// HMAC-signed role cookie, read by middleware.ts to apply page rules without
// a database call. Shared by API routes (Node) and middleware (Edge), so it
// uses Web Crypto only and stays free of server-only imports.
//
// Value: <userId>.<role>.<expires, unix seconds>.<base64url HMAC-SHA256>
// The API never trusts this cookie: withAuth checks the session in the
// database. The cookie only guards pages, so a role change applies to pages
// at the next login.
import type { UserRole } from "@/lib/db/schema";
import { USER_ROLES } from "@/lib/auth/page-access";

export const ROLE_COOKIE = "auth_role";

const encoder = new TextEncoder();

// Throws a clear error when AUTH_SECRET is missing or too short.
export function getAuthSecret(): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error(
      "AUTH_SECRET is missing or shorter than 32 characters. Set it in .env.local (and in the Vercel project settings)."
    );
  }
  return secret;
}

function toBase64Url(bytes: ArrayBuffer): string {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> | null {
  try {
    const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

function hmacKey(usage: "sign" | "verify") {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(getAuthSecret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    [usage]
  );
}

export async function signRoleCookie(claims: {
  userId: string;
  role: UserRole;
  expiresAt: Date;
}): Promise<string> {
  const expires = Math.floor(claims.expiresAt.getTime() / 1000);
  const payload = `${claims.userId}.${claims.role}.${expires}`;
  const signature = await crypto.subtle.sign(
    "HMAC",
    await hmacKey("sign"),
    encoder.encode(payload)
  );
  return `${payload}.${toBase64Url(signature)}`;
}

// The claims, or null if the value is malformed, tampered with or expired.
// crypto.subtle.verify compares the signature in constant time.
export async function verifyRoleCookie(
  value: string
): Promise<{ userId: string; role: UserRole } | null> {
  const parts = value.split(".");
  if (parts.length !== 4) return null;
  const [userId, role, expires, signature] = parts;

  const signatureBytes = fromBase64Url(signature);
  if (!signatureBytes) return null;
  const valid = await crypto.subtle.verify(
    "HMAC",
    await hmacKey("verify"),
    signatureBytes,
    encoder.encode(`${userId}.${role}.${expires}`)
  );
  if (!valid) return null;

  if (!(USER_ROLES as readonly string[]).includes(role)) return null;
  if (!/^\d+$/.test(expires) || Number(expires) * 1000 <= Date.now()) return null;

  return { userId, role: role as UserRole };
}
