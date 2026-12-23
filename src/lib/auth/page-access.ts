// Which roles may open which pages. Shared by middleware.ts (Edge) and the
// sidebar, so keep this file free of server-only imports. Pages not listed
// are open to every signed-in role (their data is scoped on the server).
// Rules: docs/PLAN.md, "Tenancy decisions".
import type { UserRole } from "@/lib/db/schema";

export const USER_ROLES = [
  "enterprise_admin",
  "dca_manager",
  "dca_agent",
] as const satisfies readonly UserRole[];

const RESTRICTED_PAGES: { path: string; roles: readonly UserRole[] }[] = [
  { path: "/dca-performance", roles: ["enterprise_admin", "dca_manager"] },
  { path: "/automation", roles: ["enterprise_admin"] },
  { path: "/audit-log", roles: ["enterprise_admin"] },
];

// Where a role lands when it opens a page it may not see.
export const FALLBACK_PAGE = "/cases";

export function canOpenPage(role: UserRole, pathname: string): boolean {
  const rule = RESTRICTED_PAGES.find(
    (page) => pathname === page.path || pathname.startsWith(`${page.path}/`)
  );
  return !rule || rule.roles.includes(role);
}
