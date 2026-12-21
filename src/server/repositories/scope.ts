import {
  and,
  eq,
  inArray,
  or,
  sql,
  type AnyColumn,
  type SQL,
} from "drizzle-orm";
import { db } from "@/lib/db";
import {
  activityLogs,
  caseNotes,
  completedCasesArchive,
  cases,
  contactAttempts,
  customers,
  dcaAgencies,
  importBatches,
  paymentRecords,
  users,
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
// matching condition in, for reads and for writes. Child rows of a case
// (notes, contact attempts, payments, timeline rows) are scoped through
// their parent case with caseChild(). Rules: docs/PLAN.md, "Tenancy
// decisions" and "Workflow decisions".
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

  // Rows whose case id column points at a case the user may see.
  function caseChild(caseIdColumn: AnyColumn): SQL {
    return inArray(
      caseIdColumn,
      db.select({ id: cases.id }).from(cases).where(caseCondition())
    );
  }

  const isAdmin = user.role === "enterprise_admin";

  return {
    user,

    cases: caseCondition,

    caseChild,

    // Private notes are for the enterprise only.
    caseNotes(): SQL {
      return isAdmin
        ? caseChild(caseNotes.caseId)
        : and(
            caseChild(caseNotes.caseId),
            sql`coalesce(${caseNotes.isPrivate}, false) = false`
          )!;
    },

    contactAttempts(): SQL {
      return caseChild(contactAttempts.caseId);
    },

    payments(): SQL {
      return caseChild(paymentRecords.caseId);
    },

    // Import batches belong to the enterprise that imported them.
    importBatches(): SQL {
      return isAdmin ? eq(importBatches.enterpriseOrgId, user.orgId) : none;
    },

    // Users of the caller's own organization (a manager's agents).
    orgUsers(): SQL {
      return eq(users.orgId, user.orgId);
    },

    // Archived (closed) cases: the enterprise sees its own, a manager its
    // agency's, an agent the cases it held.
    archive(): SQL {
      switch (user.role) {
        case "enterprise_admin":
          return eq(completedCasesArchive.enterpriseOrgId, user.orgId);
        case "dca_manager":
          return user.agencyId
            ? eq(completedCasesArchive.dcaAgencyId, user.agencyId)
            : none;
        case "dca_agent":
          return caseChild(completedCasesArchive.originalCaseId);
      }
    },

    // Audit rows about a case the user may see. The enterprise sees every
    // row; a DCA user sees its own org's rows and the enterprise's, never
    // another DCA org's (a case may have moved between agencies).
    caseTimeline(): SQL {
      const aboutVisibleCase = and(
        eq(activityLogs.entityType, "case"),
        caseChild(activityLogs.entityId)
      )!;
      if (isAdmin) return aboutVisibleCase;
      return and(
        aboutVisibleCase,
        or(
          eq(activityLogs.orgId, user.orgId),
          eq(activityLogs.orgId, activityLogs.enterpriseOrgId)
        )
      )!;
    },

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
