// The daily SLA and rules job (docs/PLAN.md section 6, "Daily job"): per
// enterprise, in one transaction under an advisory lock:
//   1. SLA alerts for open cases (at risk / breached), and the policy's
//      breach actions (escalate, notify);
//   2. the active automation rules;
//   3. monthly snapshots into dca_performance_metrics (the last 12
//      months, rebuilt every run so late payments and edits are picked up).
// Re-running is safe: alerts and notifications carry a dedupe key,
// snapshots upsert, and every action is applied only when it changes
// something. After commit the enterprise's priorities are re-ranked.
// Entry points: GET /api/cron/daily (Vercel Cron), POST /api/sla/run
// (admin) and npm run sla:run.
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { automationRules, cases, dcaAgencies, type NewCase, type SlaPolicy } from "@/lib/db/schema";
import {
  NOTIFY_ROLES,
  describeAction,
  ruleMatches,
  type Action,
  type Condition,
  type Facts,
  type NotifyRole,
} from "@/lib/automation/rules";
import { stageFor, type CaseStatus } from "@/lib/workflow/case-workflow";
import { countFailedStreak } from "@/server/engine/probability";
import { DAY_MS } from "@/server/engine/segments";
import {
  agencyCompliance30d,
  computeSla,
  DEFAULT_SLA_POLICIES,
  HOUR_MS,
  type SlaPolicyInput,
  type SlaPriority,
} from "@/server/engine/sla";
import { buildSnapshots } from "@/server/engine/snapshots";
import { conflict } from "@/server/errors";
import { toCents, fromCents } from "@/server/money";
import { listAutomationRules } from "@/server/repositories/automation-rules.repository";
import {
  listAgenciesForJob,
  listCasesForMetrics,
  listEscalationsSince,
  listLastPayments,
  listOpenCasesForJob,
  listPaymentsSince,
  tryLockDailyJob,
  type JobCaseRow,
} from "@/server/repositories/daily-job.repository";
import { listContactsOfCases } from "@/server/repositories/engine.repository";
import { listEnterpriseOrgIds } from "@/server/repositories/organizations.repository";
import { upsertPerformanceMetrics } from "@/server/repositories/performance-metrics.repository";
import { insertSlaAlertsOnce, listSlaPolicies } from "@/server/repositories/sla.repository";
import { enterpriseScope, type Scope } from "@/server/repositories/scope";
import type { Tx } from "@/server/repositories/types";
import type { AuthUser } from "./auth.service";
import { recordActivity, recordSystemActivity, type RecordActivityParams } from "./audit.service";
import { notify } from "./notifications.service";
import { rerank } from "./scoring.service";
import { slaInputOf } from "./sla-context";

export type JobTrigger =
  | { kind: "admin"; admin: AuthUser }
  | { kind: "cron" }
  | { kind: "script" };

const ACTOR_LABEL: Record<JobTrigger["kind"], string> = {
  admin: "SLA job (run from the admin panel)",
  cron: "SLA job (Vercel Cron)",
  script: "SLA job (npm run sla:run)",
};

// Open statuses a case can be escalated from (docs/PLAN.md section 6).
const ESCALATABLE: readonly CaseStatus[] = ["allocated", "contacted", "negotiating", "payment_plan"];

const SNAPSHOT_MONTHS = 12;

type PolicyRow = SlaPolicyInput & { alertAtRisk: boolean; escalateOnBreach: boolean; notifyRoles: string[] };

// Without a row: the migration's defaults.
const DEFAULT_ACTIONS: Record<SlaPriority, Omit<PolicyRow, keyof SlaPolicyInput>> = {
  critical: { alertAtRisk: true, escalateOnBreach: true, notifyRoles: ["enterprise_admin", "dca_manager"] },
  high: { alertAtRisk: true, escalateOnBreach: true, notifyRoles: ["dca_manager"] },
  medium: { alertAtRisk: true, escalateOnBreach: false, notifyRoles: [] },
  low: { alertAtRisk: false, escalateOnBreach: false, notifyRoles: [] },
};

function policyRows(rows: readonly SlaPolicy[]): Map<SlaPriority, PolicyRow> {
  const map = new Map<SlaPriority, PolicyRow>();
  for (const priority of Object.keys(DEFAULT_SLA_POLICIES) as SlaPriority[]) {
    const row = rows.find((r) => r.priority === priority);
    map.set(
      priority,
      row
        ? {
            priority,
            firstContactHours: row.firstContactHours,
            resolveHours: row.resolveHours,
            atRiskPercent: row.atRiskPercent,
            alertAtRisk: row.alertAtRisk,
            escalateOnBreach: row.escalateOnBreach,
            notifyRoles: row.notifyRoles,
          }
        : { ...DEFAULT_SLA_POLICIES[priority], ...DEFAULT_ACTIONS[priority] }
    );
  }
  return map;
}

const asNotifyRoles = (roles: readonly string[]): NotifyRole[] =>
  roles.filter((r): r is NotifyRole => (NOTIFY_ROLES as readonly string[]).includes(r));

export type RuleRunSummary = {
  ruleId: string;
  name: string;
  subject: "case" | "agency";
  matched: number;
  escalated: number;
  flaggedForReview: number;
  movedToNegotiating: number;
  agenciesFlagged: { agencyId: string; agencyName: string; compliance: number }[];
  // Agency rules: every agency's figure (null: under the minimum sample).
  agenciesEvaluated?: { agencyName: string; compliance: number | null; finishedCases: number }[];
  notifications: number;
};

export type DailyRunSummary = {
  enterpriseOrgId: string;
  trigger: JobTrigger["kind"];
  ranAt: string;
  openCasesChecked: number;
  sla: { warningsRaised: number; breachesRaised: number; escalatedOnBreach: number; notifications: number };
  rules: RuleRunSummary[];
  totals: {
    escalated: number;
    flaggedForReview: number;
    movedToNegotiating: number;
    agenciesFlagged: { agencyId: string; agencyName: string; compliance: number }[];
    alertsCreated: number;
    notificationsCreated: number;
  };
  snapshots: { months: number; rows: number };
  ranksChanged: number | null;
};

// ============================================
// One enterprise
// ============================================
export async function runDailyJob(
  enterpriseOrgId: string,
  trigger: JobTrigger,
  now = new Date()
): Promise<DailyRunSummary> {
  const scope = enterpriseScope(enterpriseOrgId);

  const summary = await db.transaction(async (tx) => {
    if (!(await tryLockDailyJob(enterpriseOrgId, tx))) {
      throw conflict("The SLA job is already running for this enterprise");
    }
    const audit = (params: Omit<RecordActivityParams, "user" | "enterpriseOrgId">) =>
      trigger.kind === "admin"
        ? recordActivity({ ...params, user: trigger.admin, enterpriseOrgId }, tx)
        : recordSystemActivity({ ...params, enterpriseOrgId, actorLabel: ACTOR_LABEL[trigger.kind] }, tx);

    const policies = policyRows(await listSlaPolicies(scope, tx));
    const open = await listOpenCasesForJob(scope, tx);
    const result: DailyRunSummary = {
      enterpriseOrgId,
      trigger: trigger.kind,
      ranAt: now.toISOString(),
      openCasesChecked: open.length,
      sla: { warningsRaised: 0, breachesRaised: 0, escalatedOnBreach: 0, notifications: 0 },
      rules: [],
      totals: { escalated: 0, flaggedForReview: 0, movedToNegotiating: 0, agenciesFlagged: [], alertsCreated: 0, notificationsCreated: 0 },
      snapshots: { months: 0, rows: 0 },
      ranksChanged: null,
    };

    // Cases change in memory as actions apply, so later steps see them.
    const byId = new Map(open.map((c) => [c.id, { ...c }]));
    const setStatus = async (c: JobCaseRow, to: CaseStatus, why: string, extra: Record<string, unknown>) => {
      const values: Partial<NewCase> = {
        status: to,
        stage: stageFor(to, c.stage),
        isEscalated: to === "escalated" || to === "legal_review",
        statusChangedAt: now,
        updatedAt: now,
      };
      await tx.update(cases).set(values).where(and(eq(cases.id, c.id), scope.cases()));
      await audit({
        action: to === "escalated" ? "escalate" : "rule_action",
        entityType: "case",
        entityId: c.id,
        entityName: c.caseNumber,
        description: `Changed case ${c.caseNumber} status from ${c.status} to ${to}: ${why}`,
        oldValues: { status: c.status },
        newValues: { status: to, automatic: true, ...extra },
      });
      Object.assign(c, { status: to, stage: values.stage, statusChangedAt: now });
    };

    // ---------- 1. SLA alerts and breach actions ----------
    for (const c of byId.values()) {
      const policy = policies.get(c.priority)!;
      const sla = computeSla(slaInputOf(c), policy, now);
      const epoch = c.assignedAt?.getTime() ?? 0;
      for (const w of [sla.firstContact, sla.resolve]) {
        if (!w) continue;
        const label = w.kind === "first_contact" ? "first contact" : "resolution";
        const warn = w.state === "at_risk" && policy.alertAtRisk;
        const breach = w.state === "breached";
        if (!warn && !breach) continue;
        const dedupeKey = `${breach ? "breach" : "warning"}:${w.kind}:${c.id}:${epoch}`;
        const [alert] = await insertSlaAlertsOnce(
          [
            {
              caseId: c.id,
              alertType: breach ? "breach" : "warning",
              kind: w.kind,
              dedupeKey,
              message: breach
                ? `Case ${c.caseNumber} breached its ${label} SLA (${c.priority}, due ${w.dueAt.toISOString().slice(0, 16).replace("T", " ")} UTC)`
                : `Case ${c.caseNumber} is at risk on its ${label} SLA (${Math.round(w.usedShare * 100)}% of the window used)`,
            },
          ],
          tx
        );
        if (!alert) continue;
        result.totals.alertsCreated += 1;
        if (!breach) {
          result.sla.warningsRaised += 1;
          continue;
        }
        result.sla.breachesRaised += 1;
        let escalated = false;
        if (policy.escalateOnBreach && ESCALATABLE.includes(c.status)) {
          await setStatus(c, "escalated", `${label} SLA breached (${c.priority} policy)`, { slaBreach: w.kind });
          escalated = true;
          result.sla.escalatedOnBreach += 1;
          result.totals.escalated += 1;
        }
        const roles = asNotifyRoles(policy.notifyRoles);
        if (roles.length) {
          const n = await notify(
            {
              enterpriseOrgId,
              roles,
              type: escalated ? "escalation" : "sla_alert",
              caseRef: { id: c.id, dcaAgencyId: c.dcaAgencyId, assignedAgentId: c.assignedAgentId },
              message: `Case ${c.caseNumber} breached its ${label} SLA${escalated ? " and was escalated" : ""}`,
              dedupeKey,
            },
            tx
          );
          result.sla.notifications += n;
          result.totals.notificationsCreated += n;
        }
      }
    }

    // ---------- 2. Automation rules ----------
    const rules = await listAutomationRules(scope, tx, { activeOnly: true });
    const caseIds = [...byId.keys()];
    const contacts = await listContactsOfCases(scope, caseIds, tx);
    const contactsByCase = new Map<string, { outcome: string; attemptedAt: Date }[]>();
    for (const ct of contacts) {
      const list = contactsByCase.get(ct.caseId) ?? [];
      list.push(ct);
      contactsByCase.set(ct.caseId, list);
    }
    const lastPayment = new Map((await listLastPayments(scope, caseIds, tx)).map((p) => [p.caseId, p.at]));
    const caseFacts = (c: JobCaseRow): Facts => {
      const since = Math.max(c.lastContact?.getTime() ?? 0, c.assignedAt?.getTime() ?? 0);
      const paidSince = Math.max(lastPayment.get(c.id)?.getTime() ?? 0, c.statusChangedAt?.getTime() ?? 0);
      return {
        hours_since_contact: since ? Math.floor((now.getTime() - since) / HOUR_MS) : null,
        failed_contact_streak: countFailedStreak(contactsByCase.get(c.id) ?? []),
        days_since_payment: paidSince ? Math.floor((now.getTime() - paidSince) / DAY_MS) : null,
        priority: c.priority,
        status: c.status,
      };
    };

    const agencies = await listAgenciesForJob(scope, tx);
    const allCases = await listCasesForMetrics(scope, tx);
    const policyMap = new Map<SlaPriority, SlaPolicyInput>([...policies].map(([k, v]) => [k, v]));
    const day = now.toISOString().slice(0, 10);

    for (const rule of rules) {
      const conditions = rule.conditions as Condition[];
      const actions = rule.actions as Action[];
      const run: RuleRunSummary = {
        ruleId: rule.id,
        name: rule.name,
        subject: rule.subject,
        matched: 0,
        escalated: 0,
        flaggedForReview: 0,
        movedToNegotiating: 0,
        agenciesFlagged: [],
        ...(rule.subject === "agency" ? { agenciesEvaluated: [] } : {}),
        notifications: 0,
      };
      const notifyRoles = actions.filter((a) => a.type === "notify").map((a) => a.role);
      const onlyNotify = actions.every((a) => a.type === "notify");
      const why = `rule "${rule.name}"`;

      if (rule.subject === "case") {
        for (const c of byId.values()) {
          if (!ruleMatches(conditions, caseFacts(c))) continue;
          run.matched += 1;
          let changed = false;
          for (const action of actions) {
            if (action.type === "escalate" && ESCALATABLE.includes(c.status)) {
              await setStatus(c, "escalated", why, { ruleId: rule.id });
              run.escalated += 1;
              changed = true;
            } else if (action.type === "set_status" && c.status === "payment_plan") {
              await setStatus(c, "negotiating", why, { ruleId: rule.id });
              run.movedToNegotiating += 1;
              changed = true;
            } else if (action.type === "flag_for_review" && !c.reviewFlaggedAt) {
              await tx
                .update(cases)
                .set({ reviewFlaggedAt: now, reviewReason: rule.name, updatedAt: now })
                .where(and(eq(cases.id, c.id), scope.cases()));
              await audit({
                action: "flag_review",
                entityType: "case",
                entityId: c.id,
                entityName: c.caseNumber,
                description: `Put case ${c.caseNumber} on the agency's review list: ${why}`,
                newValues: { reviewFlaggedAt: now.toISOString(), reviewReason: rule.name, ruleId: rule.id },
              });
              c.reviewFlaggedAt = now;
              run.flaggedForReview += 1;
              changed = true;
            }
          }
          if (notifyRoles.length && (changed || onlyNotify)) {
            run.notifications += await notify(
              {
                enterpriseOrgId,
                roles: notifyRoles,
                type: "rule",
                caseRef: { id: c.id, dcaAgencyId: c.dcaAgencyId, assignedAgentId: c.assignedAgentId },
                message: `Case ${c.caseNumber}: ${rule.name} (${actions.filter((a) => a.type !== "notify").map(describeAction).join(", ").toLowerCase() || "for your attention"})`,
                dedupeKey: `rule:${rule.id}:${c.id}:${changed ? now.getTime() : day}`,
              },
              tx
            );
          }
        }
      } else {
        for (const agency of agencies) {
          const mine = allCases.filter((c) => c.dcaAgencyId === agency.id).map(slaInputOf);
          const compliance = agencyCompliance30d(mine, policyMap, now);
          run.agenciesEvaluated?.push({ agencyName: agency.agencyName, compliance: compliance.percent, finishedCases: compliance.finished });
          if (!ruleMatches(conditions, { sla_compliance_30d: compliance.percent })) continue;
          run.matched += 1;
          let changed = false;
          for (const action of actions) {
            if (action.type === "flag_agency" && agency.status === "active") {
              await tx
                .update(dcaAgencies)
                .set({ status: "flagged", updatedAt: now })
                .where(and(eq(dcaAgencies.id, agency.id), scope.agencies()));
              await audit({
                action: "flag_agency",
                entityType: "dca_agency",
                entityId: agency.id,
                entityName: agency.agencyName,
                description: `Flagged ${agency.agencyName}: SLA compliance ${compliance.percent}% over 30 days (${why}); auto-allocation skips it`,
                oldValues: { status: agency.status },
                newValues: { status: "flagged", compliance: compliance.percent, finishedCases: compliance.finished, ruleId: rule.id },
              });
              agency.status = "flagged";
              run.agenciesFlagged.push({ agencyId: agency.id, agencyName: agency.agencyName, compliance: compliance.percent! });
              changed = true;
            }
          }
          if (notifyRoles.length && (changed || onlyNotify)) {
            run.notifications += await notify(
              {
                enterpriseOrgId,
                roles: notifyRoles,
                type: "agency_flag",
                agencyId: agency.id,
                message: `${agency.agencyName}: ${rule.name} (SLA compliance ${compliance.percent}% over 30 days)`,
                dedupeKey: `rule:${rule.id}:${agency.id}:${changed ? now.getTime() : day}`,
              },
              tx
            );
          }
        }
      }

      result.rules.push(run);
      result.totals.escalated += run.escalated;
      result.totals.flaggedForReview += run.flaggedForReview;
      result.totals.movedToNegotiating += run.movedToNegotiating;
      result.totals.agenciesFlagged.push(...run.agenciesFlagged);
      result.totals.notificationsCreated += run.notifications;
      await tx
        .update(automationRules)
        .set({ lastRunAt: now, lastRunSummary: run })
        .where(and(eq(automationRules.id, rule.id), scope.automationRules()));
    }

    // ---------- 3. Monthly snapshots ----------
    const months = SNAPSHOT_MONTHS;
    const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, 1));
    const metricsCases = await listCasesForMetrics(scope, tx);
    const [payments, escalations] = await Promise.all([
      listPaymentsSince(scope, since, tx),
      listEscalationsSince(scope, since, tx),
    ]);
    const snapshots = buildSnapshots(
      {
        cases: metricsCases.map((c) => ({
          ...slaInputOf(c),
          id: c.id,
          dcaAgencyId: c.dcaAgencyId!,
          overdueCents: toCents(c.overdueAmount),
          paidCents: toCents(c.paidAmount),
        })),
        payments: payments.map((p) => ({ caseId: p.caseId, cents: toCents(p.amount), at: p.paymentDate })),
        escalations: escalations.flatMap((e) => (e.caseId && e.at ? [{ caseId: e.caseId, at: e.at }] : [])),
        agencies: agencies.map((a) => ({ id: a.id, commissionRate: Number(a.commissionRate ?? 0) })),
        policies: policyMap,
      },
      now,
      months
    );
    const pct = (n: number | null) => (n === null ? null : n.toFixed(2));
    result.snapshots = {
      months,
      rows: await upsertPerformanceMetrics(
        snapshots.map((s) => ({
          dcaAgencyId: s.agencyId,
          enterpriseOrgId,
          periodStart: s.periodStart,
          periodEnd: s.periodEnd,
          totalCases: s.totalCases,
          activeCases: s.activeCases,
          recoveredCases: s.recoveredCases,
          recoveryRate: pct(s.recoveryRate),
          slaCompliance: pct(s.slaCompliance),
          avgResolutionDays: s.avgResolutionDays,
          totalRecovered: fromCents(s.totalRecoveredCents),
          rank: s.rank,
          trend: s.trend,
          weeklyTrend: [],
          escalationRate: pct(s.escalationRate),
          medianFirstContactHours: s.medianFirstContactHours === null ? null : s.medianFirstContactHours.toFixed(1),
          commissionCost: fromCents(s.commissionCostCents),
          updatedAt: now,
        })),
        tx
      ),
    };

    // ---------- summary row ----------
    const t = result.totals;
    await audit({
      action: "sla_run",
      entityType: "engine",
      description:
        `SLA job: ${open.length} open case(s) checked; ${t.alertsCreated} alert(s), ${t.escalated} escalation(s), ` +
        `${t.flaggedForReview} flagged for review, ${t.movedToNegotiating} back to negotiating, ` +
        `${t.agenciesFlagged.length} agency(ies) flagged, ${t.notificationsCreated} notification(s); ` +
        `${result.snapshots.rows} snapshot row(s)`,
      newValues: { ...result } as Record<string, unknown>,
    });
    return result;
  });

  // Statuses and SLA states changed: bring the priorities up to date.
  try {
    summary.ranksChanged = (await rerank(enterpriseOrgId)).ranksChanged;
  } catch (error) {
    console.error(`Re-rank after the SLA job failed for enterprise ${enterpriseOrgId}:`, error);
  }
  return summary;
}

// Every enterprise, one transaction each (cron and npm run sla:run).
export async function runDailyJobForAll(trigger: Exclude<JobTrigger, { kind: "admin" }>): Promise<DailyRunSummary[]> {
  const summaries: DailyRunSummary[] = [];
  for (const id of await listEnterpriseOrgIds()) {
    summaries.push(await runDailyJob(id, trigger));
  }
  return summaries;
}

// Plain text for the script and the release notes.
export function describeRun(s: DailyRunSummary): string[] {
  const t = s.totals;
  const lines = [
    `enterprise ${s.enterpriseOrgId}: ${s.openCasesChecked} open case(s) checked`,
    `  SLA: ${s.sla.warningsRaised} warning(s), ${s.sla.breachesRaised} breach alert(s), ${s.sla.escalatedOnBreach} escalated on breach, ${s.sla.notifications} notification(s)`,
  ];
  for (const r of s.rules) {
    const flagged = r.agenciesFlagged.map((a) => `${a.agencyName} (${a.compliance}%)`).join(", ");
    const evaluated = (r.agenciesEvaluated ?? [])
      .map((a) => `${a.agencyName} ${a.compliance === null ? "n/a" : `${a.compliance}%`} of ${a.finishedCases}`)
      .join(", ");
    lines.push(
      `  rule "${r.name}": ${r.matched} matched; escalated ${r.escalated}, flagged for review ${r.flaggedForReview}, ` +
        `to negotiating ${r.movedToNegotiating}, agencies flagged ${r.agenciesFlagged.length}${flagged ? ` [${flagged}]` : ""}, notifications ${r.notifications}` +
        (evaluated ? `; compliance over 30 days: ${evaluated}` : "")
    );
  }
  lines.push(
    `  totals: ${t.escalated} escalated, ${t.flaggedForReview} flagged for review, ${t.movedToNegotiating} moved to negotiating, ` +
      `${t.agenciesFlagged.length} agency(ies) flagged, ${t.alertsCreated} alert(s), ${t.notificationsCreated} notification(s)`,
    `  snapshots: ${s.snapshots.rows} row(s) over ${s.snapshots.months} month(s); ranks changed: ${s.ranksChanged ?? "n/a"}`
  );
  return lines;
}

export type { Scope };
