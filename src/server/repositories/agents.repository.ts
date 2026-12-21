import { and, asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import type { Scope } from "./scope";

const agentColumns = { id: true, name: true, email: true, role: true, isActive: true } as const;

// Active DCA agents of the caller's own organization.
export async function listOrgAgents(scope: Scope) {
  return db.query.users.findMany({
    where: and(scope.orgUsers(), eq(users.role, "dca_agent"), eq(users.isActive, true)),
    columns: agentColumns,
    orderBy: [asc(users.name)],
  });
}

export async function findOrgAgent(scope: Scope, id: string) {
  return db.query.users.findFirst({
    where: and(
      eq(users.id, id),
      scope.orgUsers(),
      eq(users.role, "dca_agent"),
      eq(users.isActive, true)
    ),
    columns: agentColumns,
  });
}
