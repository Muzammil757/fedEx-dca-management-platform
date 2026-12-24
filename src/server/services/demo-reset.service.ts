import bcrypt from "bcryptjs";
import { db } from "@/lib/db";
import demo from "@/lib/db/demo-accounts.json";
import { seedDemoBusinessData } from "@/lib/db/demo-data";
import type { CustomerSegment, NewAutomationRule, NewSlaPolicy } from "@/lib/db/schema";
import { forbidden, unavailable } from "@/server/errors";
import {
  deleteActivityLogs,
  deleteEnterpriseData,
  deleteNotifications,
  deleteOtherAgencies,
  deleteRevokedApiKeys,
  deleteSessionsExcept,
  findOrgByName,
  findUserWithOrgByEmail,
  listUsersOfOrgs,
  lockDemoReset,
  restoreAgency,
  restoreSeededRules,
  setPasswords,
  upsertSlaPolicies,
} from "@/server/repositories/demo-reset.repository";
import { scoped } from "@/server/repositories/scope";
import type { AuthUser } from "./auth.service";
import { recordActivity } from "./audit.service";
import { recomputeEnterprise } from "./scoring.service";

// SLA policies and automation rules as migration 0004 seeds them.
const SEEDED_POLICIES = [
  { priority: "critical", firstContactHours: 24, resolveHours: 720, alertAtRisk: true, escalateOnBreach: true, notifyRoles: ["enterprise_admin", "dca_manager"] },
  { priority: "high", firstContactHours: 48, resolveHours: 1080, alertAtRisk: true, escalateOnBreach: true, notifyRoles: ["dca_manager"] },
  { priority: "medium", firstContactHours: 72, resolveHours: 1440, alertAtRisk: true, escalateOnBreach: false, notifyRoles: [] },
  { priority: "low", firstContactHours: 120, resolveHours: 2160, alertAtRisk: false, escalateOnBreach: false, notifyRoles: [] },
] as const satisfies readonly Omit<NewSlaPolicy, "enterpriseOrgId">[];

const SEEDED_RULES = [
  {
    seedKey: "no_contact_72h",
    name: "No contact for 72 hours on a high-priority case",
    description: "Escalate and notify the DCA Manager.",
    subject: "case",
    conditions: [{ field: "hours_since_contact", op: "gte", value: 72 }, { field: "priority", op: "in", value: ["critical", "high"] }],
    actions: [{ type: "escalate" }, { type: "notify", role: "dca_manager" }],
  },
  {
    seedKey: "failed_contacts_3",
    name: "Three failed contacts in a row",
    description: "Move the case to the agency's review list.",
    subject: "case",
    conditions: [{ field: "failed_contact_streak", op: "gte", value: 3 }],
    actions: [{ type: "flag_for_review" }],
  },
  {
    seedKey: "agency_sla_below_70",
    name: "Agency SLA compliance below 70% over 30 days",
    description: "Flag the agency, which stops new auto-allocations to it.",
    subject: "agency",
    conditions: [{ field: "sla_compliance_30d", op: "lt", value: 70 }],
    actions: [{ type: "flag_agency" }, { type: "notify", role: "enterprise_admin" }],
  },
  {
    seedKey: "missed_instalment",
    name: "Payment plan with a missed instalment",
    description: "No payment for 30 days on a payment plan: back to Negotiating, alert the assigned agent.",
    subject: "case",
    conditions: [{ field: "status", op: "eq", value: "payment_plan" }, { field: "days_since_payment", op: "gte", value: 30 }],
    actions: [{ type: "set_status", status: "negotiating" }, { type: "notify", role: "assigned_agent" }],
  },
] as const satisfies readonly Omit<NewAutomationRule, "enterpriseOrgId">[];

// Legacy specialization -> segments, as npm run db:seed sets them.
const SEGMENTS: Record<string, CustomerSegment[]> = {
  consumer: ["consumer"],
  commercial: ["commercial"],
  both: ["consumer", "commercial"],
};
const agencyDefaults = (specialization: string, maxActiveCases = 50) => ({
  status: "active" as const,
  specialization,
  specializations: SEGMENTS[specialization] ?? [],
  maxActiveCases,
  performanceTarget: "75.00",
  commissionRate: "10.00",
});

const MIN_PASSWORD = 8;
function password(name: string, required: boolean): string | undefined {
  const value = process.env[name];
  if (value && value.length >= MIN_PASSWORD) return value;
  if (required) throw unavailable(`Reset demo data needs ${name} (at least ${MIN_PASSWORD} characters) on the server`);
  return undefined;
}

// ============================================
// RESET DEMO DATA (admin of the demo enterprise). One transaction under a
// lock, so it is safe to run repeatedly or twice at once: the enterprise's
// data and audit trail are deleted, settings and seeded agencies restored,
// agencies added in the app removed, passwords set as npm run db:seed sets
// them, other users signed out, and the demo seed run again. One audit row
// records the reset; the engine recompute follows after commit. Active API
// keys and monthly agency snapshots are kept; revoked keys are removed.
// docs/PLAN.md, "Phase 8 decisions".
// ============================================
export async function resetDemoData(admin: AuthUser) {
  const demoPassword = password("DEMO_PASSWORD", true)!;
  const adminPassword = password("ADMIN_PASSWORD", false) ?? demoPassword;
  const managerPassword = password("DCA_PASSWORD", false) ?? demoPassword;
  const scope = scoped(admin);
  const startedAt = Date.now();

  const report = await db.transaction(async (tx) => {
    await lockDemoReset(admin.orgId, tx);

    const enterprise = await findOrgByName(demo.enterpriseOrgName, tx);
    if (!enterprise || enterprise.id !== admin.orgId) {
      throw forbidden(`Reset demo data is only for the demo enterprise (${demo.enterpriseOrgName})`);
    }
    // The seeded DCA organizations: the first is the one its demo agents
    // belong to (its name comes from DCA_AGENCY_NAME at seed time).
    const firstAgent = await findUserWithOrgByEmail(demo.firstAgency.agents[0].email, tx);
    const second = await findOrgByName(demo.secondAgency.name, tx);
    const third = await findOrgByName(demo.thirdAgency.name, tx);
    if (!firstAgent || !second || !third) {
      throw unavailable("The demo organizations are missing. Run npm run db:seed first.");
    }
    const dcaOrgIds = [firstAgent.orgId, second.id, third.id];
    const people = await listUsersOfOrgs([admin.orgId, ...dcaOrgIds], tx);
    const firstManager = people.find((u) => u.orgId === firstAgent.orgId && u.role === "dca_manager");
    if (!firstManager) throw unavailable("The first demo agency has no manager. Run npm run db:seed first.");

    const deleted = await deleteEnterpriseData(scope, tx);
    await deleteNotifications(admin.orgId, people.map((u) => u.id), tx);
    const auditRows = await deleteActivityLogs(scope, dcaOrgIds, tx);
    await deleteRevokedApiKeys(scope, tx);

    await upsertSlaPolicies(
      SEEDED_POLICIES.map((p) => ({ ...p, notifyRoles: [...p.notifyRoles], atRiskPercent: 80, enterpriseOrgId: admin.orgId })),
      tx
    );
    await restoreSeededRules(scope, SEEDED_RULES.map((r) => ({ ...r, enterpriseOrgId: admin.orgId, active: true })), tx);
    await restoreAgency(firstAgent.orgId, agencyDefaults("both"), tx);
    await restoreAgency(second.id, agencyDefaults(demo.secondAgency.specialization), tx);
    await restoreAgency(third.id, agencyDefaults(demo.thirdAgency.specialization, demo.thirdAgency.maxActiveCases), tx);
    const agenciesRemoved = await deleteOtherAgencies(scope, dcaOrgIds, tx);

    // Three hashes, not one per user (bcrypt is slow on purpose).
    const admins = people.filter((u) => u.orgId === admin.orgId && u.role === "enterprise_admin").map((u) => u.id);
    const rest = people.filter((u) => !admins.includes(u.id) && u.id !== firstManager.id).map((u) => u.id);
    await setPasswords(admins, await bcrypt.hash(adminPassword, 12), tx);
    await setPasswords([firstManager.id], await bcrypt.hash(managerPassword, 12), tx);
    await setPasswords(rest, await bcrypt.hash(demoPassword, 12), tx);
    await deleteSessionsExcept(people.map((u) => u.id), admin.id, tx);

    await seedDemoBusinessData(tx, firstManager.email);

    const summary = {
      casesDeleted: deleted.cases,
      customersDeleted: deleted.customers,
      auditRowsDeleted: auditRows,
      agenciesRemoved,
      passwordsReset: people.length,
    };
    await recordActivity(
      {
        user: admin,
        action: "demo_reset",
        entityType: "demo_data",
        entityName: demo.enterpriseOrgName,
        description: `Reset the demo data: ${deleted.cases} case(s) and ${auditRows} audit row(s) replaced by the seeded data; ${people.length} demo password(s) reset`,
        newValues: summary,
      },
      tx
    );
    return summary;
  });

  const recompute = await recomputeEnterprise(admin.orgId, admin);
  return { ...report, openCases: recompute.openCases, seconds: Math.round((Date.now() - startedAt) / 100) / 10 };
}
