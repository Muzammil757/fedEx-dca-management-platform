import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import type { Executor } from "./types";

// With the user's organization (login needs its type).
export async function findUserByEmail(email: string) {
  return db.query.users.findFirst({
    where: eq(users.email, email),
    with: { org: { with: { dcaAgency: true } } },
  });
}

export async function findUserById(id: string) {
  return db.query.users.findFirst({
    where: eq(users.id, id),
  });
}

export async function updateLastLogin(
  userId: string,
  at: Date,
  executor: Executor = db
) {
  await executor
    .update(users)
    .set({ lastLogin: at, updatedAt: at })
    .where(eq(users.id, userId));
}
