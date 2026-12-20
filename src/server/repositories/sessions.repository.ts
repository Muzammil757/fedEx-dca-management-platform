import { and, eq, gt } from "drizzle-orm";
import { db } from "@/lib/db";
import { authSessions } from "@/lib/db/schema";
import type { Executor } from "./types";

export async function createSession(
  values: typeof authSessions.$inferInsert,
  executor: Executor = db
) {
  await executor.insert(authSessions).values(values);
}

// Unexpired session for the token, with its user.
export async function findValidSessionWithUser(token: string) {
  return db.query.authSessions.findFirst({
    where: and(
      eq(authSessions.token, token),
      gt(authSessions.expiresAt, new Date())
    ),
    with: { user: { with: { org: { with: { dcaAgency: true } } } } },
  });
}

export async function findSessionWithUser(token: string) {
  return db.query.authSessions.findFirst({
    where: eq(authSessions.token, token),
    with: { user: { with: { org: { with: { dcaAgency: true } } } } },
  });
}

export async function deleteSession(token: string, executor: Executor = db) {
  await executor.delete(authSessions).where(eq(authSessions.token, token));
}
