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

// ============================================
// ORGANIZATIONS TABLE (tenants: the enterprise and each DCA)
// ============================================
export const organizations = pgTable("organizations", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: varchar("name", { length: 255 }).unique().notNull(),
  type: orgTypeEnum("type").notNull(),
  apiKeyHash: varchar("api_key_hash", { length: 255 }),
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

    // Timing & SLA
    agingDays: integer("aging_days").default(0),
    dueDate: date("due_date"),
    slaDeadline: timestamp("sla_deadline", { withTimezone: true }),
    timeRemaining: integer("time_remaining"), // hours
    slaStatus: varchar("sla_status", { length: 20 }).default("on-track"),
    // 'on-track' | 'at-risk' | 'breached'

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

    // Legacy seeded values; no longer read (replaced by the engine above).
    aiProbability: integer("ai_probability"), // 0-100 recovery probability
    aiNextAction: text("ai_next_action"),
    aiEstResolution: varchar("ai_est_resolution", { length: 50 }),

    // Contact tracking
    lastContact: timestamp("last_contact", { withTimezone: true }),
    nextFollowUp: timestamp("next_follow_up", { withTimezone: true }),
    contactAttempts: integer("contact_attempts").default(0),

    // Set when the case is closed (archived); see docs/PLAN.md section 6.
    closedAt: timestamp("closed_at", { withTimezone: true }),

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
    index("idx_cases_sla").on(table.slaStatus),
    index("idx_cases_case_number").on(table.caseNumber),
    index("idx_cases_enterprise_org").on(table.enterpriseOrgId),
    index("idx_cases_agent").on(table.assignedAgentId),
    index("idx_cases_priority_score").on(table.priorityScore),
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
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index("idx_dca_metrics_agency").on(table.dcaAgencyId),
    index("idx_dca_metrics_period").on(table.periodStart, table.periodEnd),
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

export type ImportBatch = typeof importBatches.$inferSelect;
export type NewImportBatch = typeof importBatches.$inferInsert;

export type CustomerSegment = (typeof customerSegmentEnum.enumValues)[number];
export type AllocationMethod = (typeof allocationMethodEnum.enumValues)[number];
export type AllocationDecision = typeof allocationDecisions.$inferSelect;
export type NewAllocationDecision = typeof allocationDecisions.$inferInsert;
