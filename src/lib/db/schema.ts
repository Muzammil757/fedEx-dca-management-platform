import {
  pgTable,
  uuid,
  varchar,
  text,
  timestamp,
  integer,
  decimal,
  boolean,
  jsonb,
  date,
  index,
  pgEnum,
  smallint,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { relations, sql } from "drizzle-orm";

// ============================================
// ENUMS (the single definition of these values)
// ============================================
export const caseStatusEnum = pgEnum("case_status", [
  "unassigned",
  "allocated",
  "contacted",
  "negotiating",
  "payment_plan",
  "escalated",
  "legal_review",
  "resolved",
  "closed",
  "written_off",
]);

export const caseStageEnum = pgEnum("case_stage", [
  "initial_contact",
  "follow_up",
  "negotiation",
  "payment_plan",
  "legal_review",
  "escalated",
]);

export const casePriorityEnum = pgEnum("case_priority", [
  "critical",
  "high",
  "medium",
  "low",
]);

export const agencyStatusEnum = pgEnum("agency_status", [
  "active",
  "paused",
  "flagged",
  "terminated",
]);

export const orgTypeEnum = pgEnum("org_type", ["enterprise", "dca"]);

export const contactChannelEnum = pgEnum("contact_channel", [
  "call",
  "email",
  "visit",
]);

export const contactOutcomeEnum = pgEnum("contact_outcome", [
  "reached",
  "no_answer",
  "promise_to_pay",
  "refused",
  "dispute",
  "wrong_contact",
]);

export const importSourceEnum = pgEnum("import_source", ["csv", "api"]);

// Customer segment: an engine feature and what agencies specialize in.
export const customerSegmentEnum = pgEnum("customer_segment", [
  "consumer",
  "commercial",
]);

// How an agency was chosen: by the engine, or by an admin with a reason.
export const allocationMethodEnum = pgEnum("allocation_method", [
  "auto",
  "override",
]);

export const userRoleEnum = pgEnum("user_role", [
  "enterprise_admin",
  "dca_manager",
  "dca_agent",
]);

// The two SLA windows: first contact, and resolution (docs/PLAN.md section 6).
export const slaMilestoneEnum = pgEnum("sla_milestone", [
  "first_contact",
  "resolve",
]);

// What an automation rule is evaluated against.
export const automationSubjectEnum = pgEnum("automation_subject", [
  "case",
  "agency",
]);

export const notificationTypeEnum = pgEnum("notification_type", [
  "sla_alert",
  "escalation",
  "allocation",
  "rule",
  "agency_flag",
]);

// ============================================
// ORGANIZATIONS TABLE (tenants: the enterprise and each DCA)
// ============================================
export const organizations = pgTable("organizations", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: varchar("name", { length: 255 }).unique().notNull(),
  type: orgTypeEnum("type").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
});

// ============================================
// USERS TABLE
// ============================================
export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .references(() => organizations.id)
      .notNull(),
    email: varchar("email", { length: 255 }).unique().notNull(),
    passwordHash: varchar("password_hash", { length: 255 }).notNull(),
    name: varchar("name", { length: 255 }).notNull(),
    role: userRoleEnum("role").notNull(),
    phone: varchar("phone", { length: 50 }),
    isActive: boolean("is_active").default(true),
    lastLogin: timestamp("last_login", { withTimezone: true }),
    preferences: jsonb("preferences").default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index("idx_users_email").on(table.email),
    index("idx_users_org").on(table.orgId),
  ]
);

// ============================================
// AUTH SESSIONS TABLE
// ============================================
export const authSessions = pgTable(
  "auth_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    token: varchar("token", { length: 255 }).unique().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ipAddress: varchar("ip_address", { length: 50 }),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index("idx_auth_sessions_token").on(table.token),
    index("idx_auth_sessions_user").on(table.userId),
  ]
);

// ============================================
// CUSTOMERS TABLE (Debtors)
// ============================================
export const customers = pgTable(
  "customers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    enterpriseOrgId: uuid("enterprise_org_id")
      .references(() => organizations.id)
      .notNull(),
    name: varchar("name", { length: 255 }).notNull(),
    email: varchar("email", { length: 255 }),
    phone: varchar("phone", { length: 50 }),
    alternatePhone: varchar("alternate_phone", { length: 50 }),
    address: text("address"),
    city: varchar("city", { length: 100 }),
    state: varchar("state", { length: 100 }),
    pincode: varchar("pincode", { length: 20 }),
    creditScore: integer("credit_score"),
    riskLevel: varchar("risk_level", { length: 20 }), // 'low' | 'medium' | 'high' | 'critical'
    segment: customerSegmentEnum("segment").notNull().default("consumer"),
    notes: text("notes"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index("idx_customers_name").on(table.name),
    index("idx_customers_phone").on(table.phone),
    index("idx_customers_enterprise_org").on(table.enterpriseOrgId),
  ]
);

// ============================================
// DCA AGENCIES TABLE
// ============================================
export const dcaAgencies = pgTable(
  "dca_agencies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // The DCA organization this agency profile belongs to (one per org).
    orgId: uuid("org_id")
      .references(() => organizations.id)
      .unique()
      .notNull(),
    // Legacy link to one DCA user; kept, but scoping uses org_id.
    userId: uuid("user_id").references(() => users.id),
    agencyName: varchar("agency_name", { length: 255 }).notNull(),
    contactEmail: varchar("contact_email", { length: 255 }),
    contactPhone: varchar("contact_phone", { length: 50 }),
    address: text("address"),
    status: agencyStatusEnum("status").default("active"),
    // Legacy single value ('commercial' | 'consumer' | 'both'); kept in step
    // with `specializations`, which the engine reads.
    specialization: varchar("specialization", { length: 50 }),
    specializations: customerSegmentEnum("specializations")
      .array()
      .notNull()
      .default(sql`'{}'`),
    // Open cases the agency may hold; auto-allocation skips it at the cap.
    maxActiveCases: integer("max_active_cases").notNull().default(50),
    performanceTarget: decimal("performance_target", {
      precision: 5,
      scale: 2,
    }).default("75.00"),
    commissionRate: decimal("commission_rate", {
      precision: 5,
      scale: 2,
    }).default("10.00"),
    notes: text("notes"),
    joinedDate: date("joined_date").defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index("idx_dca_agencies_user").on(table.userId),
    index("idx_dca_agencies_status").on(table.status),
  ]
);

// ============================================
// CASES TABLE (Core Business Entity)
// ============================================
export const cases = pgTable(
  "cases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    caseNumber: varchar("case_number", { length: 50 }).unique().notNull(),
    enterpriseOrgId: uuid("enterprise_org_id")
      .references(() => organizations.id)
      .notNull(),
    // The account ID in the enterprise's own system, sent by the ingestion
    // API (POST /api/v1/ingest/cases); unique per enterprise, null for cases
    // created in the app or by CSV.
    externalAccountId: varchar("external_account_id", { length: 100 }),
    customerId: uuid("customer_id")
      .references(() => customers.id, { onDelete: "cascade" })
      .notNull(),
    dcaAgencyId: uuid("dca_agency_id").references(() => dcaAgencies.id),

    // Assignment tracking
    assignedBy: uuid("assigned_by").references(() => users.id),
    assignedAt: timestamp("assigned_at", { withTimezone: true }),
    // The DCA agent who owns the case inside the agency.
    assignedAgentId: uuid("assigned_agent_id").references(() => users.id),

    // Financial details
    originalAmount: decimal("original_amount", {
      precision: 15,
      scale: 2,
    }).notNull(),
    overdueAmount: decimal("overdue_amount", {
      precision: 15,
      scale: 2,
    }).notNull(),
    paidAmount: decimal("paid_amount", { precision: 15, scale: 2 }).default(
      "0"
    ),
    interestRate: decimal("interest_rate", { precision: 5, scale: 2 }),
    penaltyAmount: decimal("penalty_amount", { precision: 15, scale: 2 }),

    // Status & Priority
    status: caseStatusEnum("status").notNull().default("unassigned"),
    priority: casePriorityEnum("priority").notNull().default("medium"),

    // Timing: ageing and SLA status are computed from the due date and the
    // SLA facts below (docs/PLAN.md section 6), never stored.
    dueDate: date("due_date"),

    // Workflow
    stage: caseStageEnum("stage").default("initial_contact"),
    isEscalated: boolean("is_escalated").default(false),
    isPaused: boolean("is_paused").default(false),
    pauseReason: text("pause_reason"),

    // Engine output (src/server/engine): 0-1 recovery probability and the
    // 0-100 priority percentile among the enterprise's open cases. Null
    // until the first recompute.
    recoveryProbability: decimal("recovery_probability", { precision: 5, scale: 4 }),
    priorityScore: smallint("priority_score"),

    // Contact tracking
    lastContact: timestamp("last_contact", { withTimezone: true }),
    nextFollowUp: timestamp("next_follow_up", { withTimezone: true }),
    contactAttempts: integer("contact_attempts").default(0),

    // Set when the case is closed (archived); see docs/PLAN.md section 6.
    closedAt: timestamp("closed_at", { withTimezone: true }),

    // SLA facts; the SLA status itself is computed (src/server/engine/sla.ts).
    // First logged contact; ends the first-contact window.
    firstContactAt: timestamp("first_contact_at", { withTimezone: true }),
    // When the case reached `resolved`; ends the resolve window.
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    // Last status change (e.g. when a payment plan started).
    statusChangedAt: timestamp("status_changed_at", { withTimezone: true }),
    // Hours an admin added to the resolve window, with a reason (audited).
    slaExtensionHours: integer("sla_extension_hours").notNull().default(0),
    // On the agency's review list (automation rule), with why.
    reviewFlaggedAt: timestamp("review_flagged_at", { withTimezone: true }),
    reviewReason: text("review_reason"),

    // Meta
    notes: text("notes"),
    tags: jsonb("tags").default([]),

    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index("idx_cases_status").on(table.status),
    index("idx_cases_priority").on(table.priority),
    index("idx_cases_dca").on(table.dcaAgencyId),
    index("idx_cases_customer").on(table.customerId),
    index("idx_cases_case_number").on(table.caseNumber),
    index("idx_cases_enterprise_org").on(table.enterpriseOrgId),
    index("idx_cases_agent").on(table.assignedAgentId),
    index("idx_cases_priority_score").on(table.priorityScore),
    uniqueIndex("uq_cases_enterprise_external_account").on(
      table.enterpriseOrgId,
      table.externalAccountId
    ),
  ]
);

// ============================================
// DCA PERFORMANCE METRICS TABLE
// ============================================
export const dcaPerformanceMetrics = pgTable(
  "dca_performance_metrics",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dcaAgencyId: uuid("dca_agency_id")
      .references(() => dcaAgencies.id, { onDelete: "cascade" })
      .notNull(),
    // Agencies serve every enterprise: a snapshot covers one enterprise's
    // cases at the agency, so an admin sees only its own figures.
    enterpriseOrgId: uuid("enterprise_org_id")
      .references(() => organizations.id)
      .notNull(),
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),
    totalCases: integer("total_cases").default(0),
    activeCases: integer("active_cases").default(0),
    recoveredCases: integer("recovered_cases").default(0),
    recoveryRate: decimal("recovery_rate", { precision: 5, scale: 2 }).default(
      "0"
    ),
    slaCompliance: decimal("sla_compliance", {
      precision: 5,
      scale: 2,
    }).default("0"),
    avgResolutionDays: integer("avg_resolution_days").default(0),
    totalRecovered: decimal("total_recovered", {
      precision: 15,
      scale: 2,
    }).default("0"),
    rank: integer("rank"),
    trend: varchar("trend", { length: 10 }), // 'up' | 'down' | 'stable'
    weeklyTrend: jsonb("weekly_trend").default([]),
    // Monthly snapshot figures written by the daily job.
    escalationRate: decimal("escalation_rate", { precision: 5, scale: 2 }),
    medianFirstContactHours: decimal("median_first_contact_hours", {
      precision: 8,
      scale: 1,
    }),
    commissionCost: decimal("commission_cost", { precision: 15, scale: 2 }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index("idx_dca_metrics_agency").on(table.dcaAgencyId),
    index("idx_dca_metrics_period").on(table.periodStart, table.periodEnd),
    // One snapshot per agency, enterprise and month (the daily job upserts on it).
    uniqueIndex("uq_dca_metrics_agency_enterprise_period").on(
      table.dcaAgencyId,
      table.enterpriseOrgId,
      table.periodStart
    ),
  ]
);

// ============================================
// CASE NOTES TABLE
// ============================================
export const caseNotes = pgTable(
  "case_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    caseId: uuid("case_id")
      .references(() => cases.id, { onDelete: "cascade" })
      .notNull(),
    authorId: uuid("author_id")
      .references(() => users.id)
      .notNull(),
    content: text("content").notNull(),
    noteType: varchar("note_type", { length: 30 }).default("general"),
    // 'general' | 'contact' | 'payment' | 'escalation' | 'legal' | 'system'
    isPrivate: boolean("is_private").default(false), // Admin-only notes
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index("idx_case_notes_case").on(table.caseId),
    index("idx_case_notes_author").on(table.authorId),
  ]
);

// ============================================
// ACTIVITY LOGS TABLE (Audit Trail)
// ============================================
export const activityLogs = pgTable(
  "activity_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").references(() => users.id),
    // The actor's organization.
    orgId: uuid("org_id")
      .references(() => organizations.id)
      .notNull(),
    // The enterprise that owns the data (null for e.g. a DCA user's login).
    enterpriseOrgId: uuid("enterprise_org_id").references(
      () => organizations.id
    ),
    userEmail: varchar("user_email", { length: 255 }), // Denormalized for quick access
    userRole: varchar("user_role", { length: 20 }),
    action: varchar("action", { length: 50 }).notNull(),
    // 'create' | 'update' | 'delete' | 'assign' | 'unassign' | 'login' | 'logout' | 'view' | 'export'
    entityType: varchar("entity_type", { length: 50 }).notNull(),
    // 'customer' | 'case' | 'dca_agency' | 'user' | 'payment'
    entityId: uuid("entity_id"),
    entityName: varchar("entity_name", { length: 255 }), // Denormalized
    description: text("description"),
    oldValues: jsonb("old_values"),
    newValues: jsonb("new_values"),
    ipAddress: varchar("ip_address", { length: 50 }),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index("idx_activity_logs_user").on(table.userId),
    index("idx_activity_logs_entity").on(table.entityType, table.entityId),
    index("idx_activity_logs_action").on(table.action),
    index("idx_activity_logs_created").on(table.createdAt),
    index("idx_activity_logs_org").on(table.orgId),
    index("idx_activity_logs_enterprise_org").on(table.enterpriseOrgId),
  ]
);

// ============================================
// SLA ALERTS TABLE
// ============================================
export const slaAlerts = pgTable(
  "sla_alerts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    caseId: uuid("case_id")
      .references(() => cases.id, { onDelete: "cascade" })
      .notNull(),
    alertType: varchar("alert_type", { length: 20 }).notNull(),
    // 'warning' | 'breach' | 'critical'
    // Which SLA window raised it; null for alerts from before v0.7.0.
    kind: slaMilestoneEnum("kind"),
    // e.g. "breach:resolve:<caseId>": the daily job raises each alert once.
    dedupeKey: varchar("dedupe_key", { length: 200 }).unique(),
    message: text("message").notNull(),
    isRead: boolean("is_read").default(false),
    readBy: uuid("read_by").references(() => users.id),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index("idx_sla_alerts_case").on(table.caseId),
    index("idx_sla_alerts_unread").on(table.isRead),
  ]
);

// ============================================
// PAYMENT RECORDS TABLE
// ============================================
export const paymentRecords = pgTable(
  "payment_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    caseId: uuid("case_id")
      .references(() => cases.id, { onDelete: "cascade" })
      .notNull(),
    amount: decimal("amount", { precision: 15, scale: 2 }).notNull(),
    paymentDate: timestamp("payment_date", { withTimezone: true }).notNull(),
    paymentMethod: varchar("payment_method", { length: 50 }),
    // 'cash' | 'bank_transfer' | 'upi' | 'cheque' | 'card' | 'other'
    referenceNumber: varchar("reference_number", { length: 100 }),
    notes: text("notes"),
    recordedBy: uuid("recorded_by")
      .references(() => users.id)
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index("idx_payment_records_case").on(table.caseId),
    index("idx_payment_records_date").on(table.paymentDate),
  ]
);

// ============================================
// CONTACT ATTEMPTS TABLE (scoped through the parent case)
// ============================================
export const contactAttempts = pgTable(
  "contact_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    caseId: uuid("case_id")
      .references(() => cases.id, { onDelete: "cascade" })
      .notNull(),
    agentId: uuid("agent_id")
      .references(() => users.id)
      .notNull(),
    channel: contactChannelEnum("channel").notNull(),
    outcome: contactOutcomeEnum("outcome").notNull(),
    notes: text("notes"),
    attemptedAt: timestamp("attempted_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index("idx_contact_attempts_case").on(table.caseId),
    index("idx_contact_attempts_agent").on(table.agentId),
  ]
);

// ============================================
// IMPORT BATCHES TABLE (case intake audit)
// ============================================
export const importBatches = pgTable(
  "import_batches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    enterpriseOrgId: uuid("enterprise_org_id")
      .references(() => organizations.id)
      .notNull(),
    source: importSourceEnum("source").notNull(),
    fileName: varchar("file_name", { length: 255 }),
    rowsOk: integer("rows_ok").notNull().default(0),
    rowsFailed: integer("rows_failed").notNull().default(0),
    // [{ row, errors: string[] }] for the rejected rows
    errors: jsonb("errors").notNull().default([]),
    createdBy: uuid("created_by")
      .references(() => users.id)
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index("idx_import_batches_enterprise_org").on(table.enterpriseOrgId),
  ]
);

// ============================================
// ALLOCATION DECISIONS TABLE (why a case went to an agency)
// Scoped through its case; enterprise_org_id is kept for audit queries.
// ============================================
export const allocationDecisions = pgTable(
  "allocation_decisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    caseId: uuid("case_id")
      .references(() => cases.id, { onDelete: "cascade" })
      .notNull(),
    enterpriseOrgId: uuid("enterprise_org_id")
      .references(() => organizations.id)
      .notNull(),
    // Null when no agency was eligible (the case stayed unassigned).
    chosenAgencyId: uuid("chosen_agency_id").references(() => dcaAgencies.id),
    method: allocationMethodEnum("method").notNull(),
    // The engine's score table: one entry per agency, eligible or not.
    scores: jsonb("scores").notNull().default([]),
    recoveryProbability: decimal("recovery_probability", { precision: 5, scale: 4 }),
    priorityScore: smallint("priority_score"),
    reason: text("reason"),
    // Shared by the decisions of one batch allocation run.
    batchId: uuid("batch_id"),
    decidedBy: uuid("decided_by")
      .references(() => users.id)
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index("idx_allocation_decisions_case").on(table.caseId),
    index("idx_allocation_decisions_enterprise_org").on(table.enterpriseOrgId),
    index("idx_allocation_decisions_batch").on(table.batchId),
  ]
);

// ============================================
// SLA POLICIES TABLE (one per enterprise and priority; admin-editable)
// ============================================
export const slaPolicies = pgTable(
  "sla_policies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    enterpriseOrgId: uuid("enterprise_org_id")
      .references(() => organizations.id)
      .notNull(),
    priority: casePriorityEnum("priority").notNull(),
    firstContactHours: integer("first_contact_hours").notNull(),
    resolveHours: integer("resolve_hours").notNull(),
    // Share of a window after which an open case is "at risk".
    atRiskPercent: smallint("at_risk_percent").notNull().default(80),
    // Raise a warning alert when a case becomes at risk.
    alertAtRisk: boolean("alert_at_risk").notNull().default(true),
    // On breach: escalate the case, and notify these roles.
    escalateOnBreach: boolean("escalate_on_breach").notNull().default(false),
    notifyRoles: userRoleEnum("notify_roles")
      .array()
      .notNull()
      .default(sql`'{}'`),
    updatedBy: uuid("updated_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    uniqueIndex("uq_sla_policies_enterprise_priority").on(
      table.enterpriseOrgId,
      table.priority
    ),
  ]
);

// ============================================
// AUTOMATION RULES TABLE ("if X then Y", run by the daily job)
// conditions: [{ field, op, value }]; actions: [{ type, ... }]. The shapes
// are validated by zod (src/server/validation/automation-rules.ts).
// ============================================
export const automationRules = pgTable(
  "automation_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    enterpriseOrgId: uuid("enterprise_org_id")
      .references(() => organizations.id)
      .notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    description: text("description"),
    subject: automationSubjectEnum("subject").notNull(),
    conditions: jsonb("conditions").notNull().default([]),
    actions: jsonb("actions").notNull().default([]),
    active: boolean("active").notNull().default(true),
    // Identifies the four seeded rules, so seeding stays idempotent.
    seedKey: varchar("seed_key", { length: 50 }),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    lastRunSummary: jsonb("last_run_summary"),
    createdBy: uuid("created_by").references(() => users.id),
    updatedBy: uuid("updated_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index("idx_automation_rules_enterprise_org").on(table.enterpriseOrgId),
    uniqueIndex("uq_automation_rules_seed_key").on(
      table.enterpriseOrgId,
      table.seedKey
    ),
  ]
);

// ============================================
// NOTIFICATIONS TABLE (in-app bell; a user sees only their own)
// ============================================
export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    enterpriseOrgId: uuid("enterprise_org_id")
      .references(() => organizations.id)
      .notNull(),
    type: notificationTypeEnum("type").notNull(),
    caseId: uuid("case_id").references(() => cases.id, { onDelete: "cascade" }),
    dcaAgencyId: uuid("dca_agency_id").references(() => dcaAgencies.id, {
      onDelete: "cascade",
    }),
    message: text("message").notNull(),
    // Per user: the daily job sends each notification once.
    dedupeKey: varchar("dedupe_key", { length: 200 }),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index("idx_notifications_user_read").on(table.userId, table.readAt),
    uniqueIndex("uq_notifications_user_dedupe").on(
      table.userId,
      table.dedupeKey
    ),
  ]
);

// ============================================
// API KEYS TABLE (ingestion API; several per enterprise, revocable)
// Only the SHA-256 hash of a key is stored; the key is shown once.
// ============================================
export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    enterpriseOrgId: uuid("enterprise_org_id")
      .references(() => organizations.id)
      .notNull(),
    name: varchar("name", { length: 100 }).notNull(),
    // The first characters of the key, so an admin can tell keys apart.
    prefix: varchar("prefix", { length: 16 }).notNull(),
    keyHash: varchar("key_hash", { length: 64 }).unique().notNull(),
    // Ingestion acts for this admin (audit rows and import batches).
    createdBy: uuid("created_by")
      .references(() => users.id)
      .notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: uuid("revoked_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [index("idx_api_keys_enterprise_org").on(table.enterpriseOrgId)]
);

// ============================================
// COMPLETED CASES ARCHIVE TABLE
// ============================================
export const completedCasesArchive = pgTable("completed_cases_archive", {
  id: uuid("id").primaryKey().defaultRandom(),
  originalCaseId: uuid("original_case_id"),
  enterpriseOrgId: uuid("enterprise_org_id")
    .references(() => organizations.id)
    .notNull(),
  caseNumber: varchar("case_number", { length: 50 }).notNull(),
  customerName: varchar("customer_name", { length: 255 }),
  customerPhone: varchar("customer_phone", { length: 50 }),
  dcaAgencyId: uuid("dca_agency_id").references(() => dcaAgencies.id),
  dcaAgencyName: varchar("dca_agency_name", { length: 255 }),
  resolutionType: varchar("resolution_type", { length: 30 }),
  // 'full_payment' | 'partial_settlement' | 'written_off' | 'disputed'
  originalAmount: decimal("original_amount", { precision: 15, scale: 2 }),
  recoveredAmount: decimal("recovered_amount", { precision: 15, scale: 2 }),
  recoveryPercentage: decimal("recovery_percentage", { precision: 5, scale: 2 }),
  totalDays: integer("total_days"),
  closedBy: uuid("closed_by").references(() => users.id),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
});

// ============================================
// RELATIONS
// ============================================

export const organizationsRelations = relations(
  organizations,
  ({ many, one }) => ({
    users: many(users),
    dcaAgency: one(dcaAgencies, {
      fields: [organizations.id],
      references: [dcaAgencies.orgId],
    }),
  })
);

export const usersRelations = relations(users, ({ many, one }) => ({
  org: one(organizations, {
    fields: [users.orgId],
    references: [organizations.id],
  }),
  sessions: many(authSessions),
  activities: many(activityLogs),
  notes: many(caseNotes),
  customersCreated: many(customers),
  dcaAgency: one(dcaAgencies, {
    fields: [users.id],
    references: [dcaAgencies.userId],
  }),
}));

export const authSessionsRelations = relations(authSessions, ({ one }) => ({
  user: one(users, {
    fields: [authSessions.userId],
    references: [users.id],
  }),
}));

export const customersRelations = relations(customers, ({ many, one }) => ({
  cases: many(cases),
  createdByUser: one(users, {
    fields: [customers.createdBy],
    references: [users.id],
  }),
}));

export const dcaAgenciesRelations = relations(dcaAgencies, ({ many, one }) => ({
  cases: many(cases),
  org: one(organizations, {
    fields: [dcaAgencies.orgId],
    references: [organizations.id],
  }),
  user: one(users, {
    fields: [dcaAgencies.userId],
    references: [users.id],
  }),
  metrics: many(dcaPerformanceMetrics),
}));

export const casesRelations = relations(cases, ({ one, many }) => ({
  customer: one(customers, {
    fields: [cases.customerId],
    references: [customers.id],
  }),
  dcaAgency: one(dcaAgencies, {
    fields: [cases.dcaAgencyId],
    references: [dcaAgencies.id],
  }),
  assignedByUser: one(users, {
    fields: [cases.assignedBy],
    references: [users.id],
  }),
  assignedAgent: one(users, {
    fields: [cases.assignedAgentId],
    references: [users.id],
  }),
  caseNotes: many(caseNotes),
  alerts: many(slaAlerts),
  payments: many(paymentRecords),
  contacts: many(contactAttempts),
  allocationDecisions: many(allocationDecisions),
}));

export const dcaPerformanceMetricsRelations = relations(
  dcaPerformanceMetrics,
  ({ one }) => ({
    dcaAgency: one(dcaAgencies, {
      fields: [dcaPerformanceMetrics.dcaAgencyId],
      references: [dcaAgencies.id],
    }),
  })
);

export const caseNotesRelations = relations(caseNotes, ({ one }) => ({
  case: one(cases, {
    fields: [caseNotes.caseId],
    references: [cases.id],
  }),
  author: one(users, {
    fields: [caseNotes.authorId],
    references: [users.id],
  }),
}));

export const activityLogsRelations = relations(activityLogs, ({ one }) => ({
  user: one(users, {
    fields: [activityLogs.userId],
    references: [users.id],
  }),
}));

export const slaAlertsRelations = relations(slaAlerts, ({ one }) => ({
  case: one(cases, {
    fields: [slaAlerts.caseId],
    references: [cases.id],
  }),
  readByUser: one(users, {
    fields: [slaAlerts.readBy],
    references: [users.id],
  }),
}));

export const paymentRecordsRelations = relations(paymentRecords, ({ one }) => ({
  case: one(cases, {
    fields: [paymentRecords.caseId],
    references: [cases.id],
  }),
  recordedByUser: one(users, {
    fields: [paymentRecords.recordedBy],
    references: [users.id],
  }),
}));

export const contactAttemptsRelations = relations(
  contactAttempts,
  ({ one }) => ({
    case: one(cases, {
      fields: [contactAttempts.caseId],
      references: [cases.id],
    }),
    agent: one(users, {
      fields: [contactAttempts.agentId],
      references: [users.id],
    }),
  })
);

export const apiKeysRelations = relations(apiKeys, ({ one }) => ({
  createdByUser: one(users, {
    fields: [apiKeys.createdBy],
    references: [users.id],
  }),
}));

export const importBatchesRelations = relations(importBatches, ({ one }) => ({
  createdByUser: one(users, {
    fields: [importBatches.createdBy],
    references: [users.id],
  }),
}));

export const allocationDecisionsRelations = relations(
  allocationDecisions,
  ({ one }) => ({
    case: one(cases, {
      fields: [allocationDecisions.caseId],
      references: [cases.id],
    }),
    chosenAgency: one(dcaAgencies, {
      fields: [allocationDecisions.chosenAgencyId],
      references: [dcaAgencies.id],
    }),
    decidedByUser: one(users, {
      fields: [allocationDecisions.decidedBy],
      references: [users.id],
    }),
  })
);

// ============================================
// TYPE EXPORTS
// ============================================
export type Organization = typeof organizations.$inferSelect;
export type NewOrganization = typeof organizations.$inferInsert;
export type OrgType = (typeof orgTypeEnum.enumValues)[number];
export type UserRole = (typeof userRoleEnum.enumValues)[number];

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;

export type Customer = typeof customers.$inferSelect;
export type NewCustomer = typeof customers.$inferInsert;

export type DcaAgency = typeof dcaAgencies.$inferSelect;
export type NewDcaAgency = typeof dcaAgencies.$inferInsert;

export type Case = typeof cases.$inferSelect;
export type NewCase = typeof cases.$inferInsert;

export type CaseNote = typeof caseNotes.$inferSelect;
export type NewCaseNote = typeof caseNotes.$inferInsert;

export type ActivityLog = typeof activityLogs.$inferSelect;
export type NewActivityLog = typeof activityLogs.$inferInsert;

export type PaymentRecord = typeof paymentRecords.$inferSelect;
export type NewPaymentRecord = typeof paymentRecords.$inferInsert;

export type ContactAttempt = typeof contactAttempts.$inferSelect;
export type NewContactAttempt = typeof contactAttempts.$inferInsert;
export type ContactChannel = (typeof contactChannelEnum.enumValues)[number];
export type ContactOutcome = (typeof contactOutcomeEnum.enumValues)[number];

export type CompletedCaseArchive = typeof completedCasesArchive.$inferSelect;
export type NewCompletedCaseArchive = typeof completedCasesArchive.$inferInsert;

export type ApiKey = typeof apiKeys.$inferSelect;
export type NewApiKey = typeof apiKeys.$inferInsert;

export type ImportBatch = typeof importBatches.$inferSelect;
export type NewImportBatch = typeof importBatches.$inferInsert;

export type CustomerSegment = (typeof customerSegmentEnum.enumValues)[number];
export type AllocationMethod = (typeof allocationMethodEnum.enumValues)[number];
export type AllocationDecision = typeof allocationDecisions.$inferSelect;
export type NewAllocationDecision = typeof allocationDecisions.$inferInsert;

export type CasePriority = (typeof casePriorityEnum.enumValues)[number];
export type SlaMilestone = (typeof slaMilestoneEnum.enumValues)[number];
export type SlaPolicy = typeof slaPolicies.$inferSelect;
export type NewSlaPolicy = typeof slaPolicies.$inferInsert;
export type SlaAlert = typeof slaAlerts.$inferSelect;
export type NewSlaAlert = typeof slaAlerts.$inferInsert;
export type AutomationSubject = (typeof automationSubjectEnum.enumValues)[number];
export type AutomationRule = typeof automationRules.$inferSelect;
export type NewAutomationRule = typeof automationRules.$inferInsert;
export type NotificationType = (typeof notificationTypeEnum.enumValues)[number];
export type Notification = typeof notifications.$inferSelect;
export type NewNotification = typeof notifications.$inferInsert;
export type DcaPerformanceMetric = typeof dcaPerformanceMetrics.$inferSelect;
export type NewDcaPerformanceMetric = typeof dcaPerformanceMetrics.$inferInsert;
