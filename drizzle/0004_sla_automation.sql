CREATE TYPE "public"."automation_subject" AS ENUM('case', 'agency');--> statement-breakpoint
CREATE TYPE "public"."notification_type" AS ENUM('sla_alert', 'escalation', 'allocation', 'rule', 'agency_flag');--> statement-breakpoint
CREATE TYPE "public"."sla_milestone" AS ENUM('first_contact', 'resolve');--> statement-breakpoint
CREATE TABLE "automation_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"enterprise_org_id" uuid NOT NULL,
	"name" varchar(120) NOT NULL,
	"description" text,
	"subject" "automation_subject" NOT NULL,
	"conditions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"actions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"seed_key" varchar(50),
	"last_run_at" timestamp with time zone,
	"last_run_summary" jsonb,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"enterprise_org_id" uuid NOT NULL,
	"type" "notification_type" NOT NULL,
	"case_id" uuid,
	"dca_agency_id" uuid,
	"message" text NOT NULL,
	"dedupe_key" varchar(200),
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "sla_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"enterprise_org_id" uuid NOT NULL,
	"priority" "case_priority" NOT NULL,
	"first_contact_hours" integer NOT NULL,
	"resolve_hours" integer NOT NULL,
	"at_risk_percent" smallint DEFAULT 80 NOT NULL,
	"alert_at_risk" boolean DEFAULT true NOT NULL,
	"escalate_on_breach" boolean DEFAULT false NOT NULL,
	"notify_roles" "user_role"[] DEFAULT '{}' NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "cases" ADD COLUMN "first_contact_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "cases" ADD COLUMN "resolved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "cases" ADD COLUMN "status_changed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "cases" ADD COLUMN "sla_extension_hours" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "cases" ADD COLUMN "review_flagged_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "cases" ADD COLUMN "review_reason" text;--> statement-breakpoint
ALTER TABLE "dca_performance_metrics" ADD COLUMN "escalation_rate" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "dca_performance_metrics" ADD COLUMN "median_first_contact_hours" numeric(8, 1);--> statement-breakpoint
ALTER TABLE "dca_performance_metrics" ADD COLUMN "commission_cost" numeric(15, 2);--> statement-breakpoint
ALTER TABLE "dca_performance_metrics" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now();--> statement-breakpoint
ALTER TABLE "sla_alerts" ADD COLUMN "kind" "sla_milestone";--> statement-breakpoint
ALTER TABLE "sla_alerts" ADD COLUMN "dedupe_key" varchar(200);--> statement-breakpoint
ALTER TABLE "automation_rules" ADD CONSTRAINT "automation_rules_enterprise_org_id_organizations_id_fk" FOREIGN KEY ("enterprise_org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_rules" ADD CONSTRAINT "automation_rules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_rules" ADD CONSTRAINT "automation_rules_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_enterprise_org_id_organizations_id_fk" FOREIGN KEY ("enterprise_org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_dca_agency_id_dca_agencies_id_fk" FOREIGN KEY ("dca_agency_id") REFERENCES "public"."dca_agencies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sla_policies" ADD CONSTRAINT "sla_policies_enterprise_org_id_organizations_id_fk" FOREIGN KEY ("enterprise_org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sla_policies" ADD CONSTRAINT "sla_policies_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_automation_rules_enterprise_org" ON "automation_rules" USING btree ("enterprise_org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_automation_rules_seed_key" ON "automation_rules" USING btree ("enterprise_org_id","seed_key");--> statement-breakpoint
CREATE INDEX "idx_notifications_user_read" ON "notifications" USING btree ("user_id","read_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_notifications_user_dedupe" ON "notifications" USING btree ("user_id","dedupe_key");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_sla_policies_enterprise_priority" ON "sla_policies" USING btree ("enterprise_org_id","priority");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_dca_metrics_agency_period" ON "dca_performance_metrics" USING btree ("dca_agency_id","period_start");--> statement-breakpoint
ALTER TABLE "sla_alerts" ADD CONSTRAINT "sla_alerts_dedupe_key_unique" UNIQUE("dedupe_key");--> statement-breakpoint
-- Backfill (hand-added): first contact = earliest contact attempt, else the stored last contact; a case already past first contact with no record counts as contacted at allocation.
UPDATE "cases" SET "first_contact_at" = COALESCE((SELECT min(ca."attempted_at") FROM "contact_attempts" ca WHERE ca."case_id" = "cases"."id"), "last_contact", CASE WHEN "status" IN ('contacted', 'negotiating', 'payment_plan', 'legal_review', 'resolved', 'closed') THEN COALESCE("assigned_at", "created_at") END);--> statement-breakpoint
-- Backfill (hand-added): resolved/closed cases resolved at their close time, else their last update.
UPDATE "cases" SET "resolved_at" = COALESCE("closed_at", "updated_at") WHERE "status" IN ('resolved', 'closed');--> statement-breakpoint
-- Backfill (hand-added): last status change, best known.
UPDATE "cases" SET "status_changed_at" = COALESCE("closed_at", "updated_at", "created_at");--> statement-breakpoint
-- Data (hand-added): default SLA policies (docs/PLAN.md section 6) for every existing enterprise.
INSERT INTO "sla_policies" ("enterprise_org_id", "priority", "first_contact_hours", "resolve_hours", "alert_at_risk", "escalate_on_breach", "notify_roles") SELECT o."id", v."priority"::"case_priority", v."fc", v."rs", v."ar", v."esc", v."roles"::"user_role"[] FROM "organizations" o CROSS JOIN (VALUES ('critical', 24, 720, true, true, '{enterprise_admin,dca_manager}'), ('high', 48, 1080, true, true, '{dca_manager}'), ('medium', 72, 1440, true, false, '{}'), ('low', 120, 2160, false, false, '{}')) AS v("priority", "fc", "rs", "ar", "esc", "roles") WHERE o."type" = 'enterprise' ON CONFLICT DO NOTHING;--> statement-breakpoint
-- Data (hand-added): the four seeded automation rules (docs/PLAN.md section 6) for every existing enterprise.
INSERT INTO "automation_rules" ("enterprise_org_id", "seed_key", "name", "description", "subject", "conditions", "actions") SELECT o."id", v."key", v."name", v."descr", v."subject"::"automation_subject", v."conds"::jsonb, v."acts"::jsonb FROM "organizations" o CROSS JOIN (VALUES
  ('no_contact_72h', 'No contact for 72 hours on a high-priority case', 'Escalate and notify the DCA Manager.', 'case', '[{"field":"hours_since_contact","op":"gte","value":72},{"field":"priority","op":"in","value":["critical","high"]}]', '[{"type":"escalate"},{"type":"notify","role":"dca_manager"}]'),
  ('failed_contacts_3', 'Three failed contacts in a row', 'Move the case to the agency''s review list.', 'case', '[{"field":"failed_contact_streak","op":"gte","value":3}]', '[{"type":"flag_for_review"}]'),
  ('agency_sla_below_70', 'Agency SLA compliance below 70% over 30 days', 'Flag the agency, which stops new auto-allocations to it.', 'agency', '[{"field":"sla_compliance_30d","op":"lt","value":70}]', '[{"type":"flag_agency"},{"type":"notify","role":"enterprise_admin"}]'),
  ('missed_instalment', 'Payment plan with a missed instalment', 'No payment for 30 days on a payment plan: back to Negotiating, alert the assigned agent.', 'case', '[{"field":"status","op":"eq","value":"payment_plan"},{"field":"days_since_payment","op":"gte","value":30}]', '[{"type":"set_status","status":"negotiating"},{"type":"notify","role":"assigned_agent"}]')
) AS v("key", "name", "descr", "subject", "conds", "acts") WHERE o."type" = 'enterprise' ON CONFLICT DO NOTHING;
