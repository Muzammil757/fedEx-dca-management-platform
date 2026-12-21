import { and, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  activityLogs,
  cases,
  customers,
  dcaAgencies,
  type UserRole,
} from "@/lib/db/schema";

// The caller, as the session resolved it (AuthUser satisfies this).
export type ScopeUser = {
  id: string;
  role: UserRole;
  orgId: string;
  agencyId: string | null;
};

const none = sql`false`;

// ============================================
// scoped(user): the WHERE condition for each kind of tenant data the user
// may see. Every repository query on tenant data takes a Scope and ANDs the
// matching condition in, for reads and for writes. Child rows (notes,
// payments, alerts, metrics) are only loaded through a scoped parent case or
// agency. Rules: docs/PLAN.md, "Tenancy decisions".
// ============================================
export function scoped(user: ScopeUser) {
  function caseCondition(): SQL {
    switch (user.role) {
      case "enterprise_admin":
        return eq(cases.enterpriseOrgId, user.orgId);
      case "dca_manager":
        return user.agencyId ? eq(cases.dcaAgencyId, user.agencyId) : none;
      case "dca_agent":
        return user.agencyId
          ? and(
              eq(cases.dcaAgencyId, user.agencyId),
              eq(cases.assignedAgentId, user.id)
            )!
          : none;
    }
  }

  return {
    user,

    cases: caseCondition,

    // Enterprise: its own customers. DCA: only customers of cases it sees.
    customers(): SQL {
      if (user.role === "enterprise_admin") {
        return eq(customers.enterpriseOrgId, user.orgId);
      }
      return inArray(
        customers.id,
        db.select({ id: cases.customerId }).from(cases).where(caseCondition())
      );
    },

    // Enterprise: every agency (DCAs are shared). DCA: its own agency.
    agencies(): SQL {
      if (user.role === "enterprise_admin") return sql`true`;
      return user.agencyId ? eq(dcaAgencies.id, user.agencyId) : none;
    },

    // Enterprise: rows about its data or by its users. DCA manager: its
    // org's rows. DCA agent: its own rows.
    activityLogs(): SQL {
      switch (user.role) {
        case "enterprise_admin":
          return or(
            eq(activityLogs.enterpriseOrgId, user.orgId),
            eq(activityLogs.orgId, user.orgId)
          )!;
        case "dca_manager":
          return eq(activityLogs.orgId, user.orgId);
        case "dca_agent":
          return eq(activityLogs.userId, user.id);
      }
    },
  };
}

export type Scope = ReturnType<typeof scoped>;
