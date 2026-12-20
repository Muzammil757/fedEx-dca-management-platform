CREATE TYPE "public"."agency_status" AS ENUM('active', 'paused', 'flagged', 'terminated');--> statement-breakpoint
CREATE TYPE "public"."case_priority" AS ENUM('critical', 'high', 'medium', 'low');--> statement-breakpoint
CREATE TYPE "public"."case_stage" AS ENUM('initial_contact', 'follow_up', 'negotiation', 'payment_plan', 'legal_review', 'escalated');--> statement-breakpoint
CREATE TYPE "public"."case_status" AS ENUM('unassigned', 'allocated', 'contacted', 'negotiating', 'payment_plan', 'escalated', 'legal_review', 'resolved', 'closed', 'written_off');--> statement-breakpoint
CREATE TABLE "activity_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"user_email" varchar(255),
	"user_role" varchar(20),
	"action" varchar(50) NOT NULL,
	"entity_type" varchar(50) NOT NULL,
	"entity_id" uuid,
	"entity_name" varchar(255),
	"description" text,
	"old_values" jsonb,
	"new_values" jsonb,
	"ip_address" varchar(50),
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "auth_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token" varchar(255) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"ip_address" varchar(50),
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "auth_sessions_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "case_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"case_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"content" text NOT NULL,
	"note_type" varchar(30) DEFAULT 'general',
	"is_private" boolean DEFAULT false,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "cases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"case_number" varchar(50) NOT NULL,
	"customer_id" uuid NOT NULL,
	"dca_agency_id" uuid,
	"assigned_by" uuid,
	"assigned_at" timestamp with time zone,
	"original_amount" numeric(15, 2) NOT NULL,
	"overdue_amount" numeric(15, 2) NOT NULL,
	"paid_amount" numeric(15, 2) DEFAULT '0',
	"interest_rate" numeric(5, 2),
	"penalty_amount" numeric(15, 2),
	"status" "case_status" DEFAULT 'unassigned' NOT NULL,
	"priority" "case_priority" DEFAULT 'medium' NOT NULL,
	"aging_days" integer DEFAULT 0,
	"due_date" date,
	"sla_deadline" timestamp with time zone,
	"time_remaining" integer,
	"sla_status" varchar(20) DEFAULT 'on-track',
	"stage" "case_stage" DEFAULT 'initial_contact',
	"is_escalated" boolean DEFAULT false,
	"is_paused" boolean DEFAULT false,
	"pause_reason" text,
	"ai_probability" integer,
	"ai_next_action" text,
	"ai_est_resolution" varchar(50),
	"last_contact" timestamp with time zone,
	"next_follow_up" timestamp with time zone,
	"contact_attempts" integer DEFAULT 0,
	"notes" text,
	"tags" jsonb DEFAULT '[]'::jsonb,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "cases_case_number_unique" UNIQUE("case_number")
);
--> statement-breakpoint
CREATE TABLE "completed_cases_archive" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"original_case_id" uuid,
	"case_number" varchar(50) NOT NULL,
	"customer_name" varchar(255),
	"customer_phone" varchar(50),
	"dca_agency_id" uuid,
	"dca_agency_name" varchar(255),
	"resolution_type" varchar(30),
	"original_amount" numeric(15, 2),
	"recovered_amount" numeric(15, 2),
	"recovery_percentage" numeric(5, 2),
	"total_days" integer,
	"closed_by" uuid,
	"closed_at" timestamp with time zone,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(255) NOT NULL,
	"email" varchar(255),
	"phone" varchar(50),
	"alternate_phone" varchar(50),
	"address" text,
	"city" varchar(100),
	"state" varchar(100),
	"pincode" varchar(20),
	"credit_score" integer,
	"risk_level" varchar(20),
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "dca_agencies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"agency_name" varchar(255) NOT NULL,
	"contact_email" varchar(255),
	"contact_phone" varchar(50),
	"address" text,
	"status" "agency_status" DEFAULT 'active',
	"specialization" varchar(50),
	"performance_target" numeric(5, 2) DEFAULT '75.00',
	"commission_rate" numeric(5, 2) DEFAULT '10.00',
	"notes" text,
	"joined_date" date DEFAULT now(),
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "dca_performance_metrics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dca_agency_id" uuid NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"total_cases" integer DEFAULT 0,
	"active_cases" integer DEFAULT 0,
	"recovered_cases" integer DEFAULT 0,
	"recovery_rate" numeric(5, 2) DEFAULT '0',
	"sla_compliance" numeric(5, 2) DEFAULT '0',
	"avg_resolution_days" integer DEFAULT 0,
	"total_recovered" numeric(15, 2) DEFAULT '0',
	"rank" integer,
	"trend" varchar(10),
	"weekly_trend" jsonb DEFAULT '[]'::jsonb,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "payment_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"case_id" uuid NOT NULL,
	"amount" numeric(15, 2) NOT NULL,
	"payment_date" timestamp with time zone NOT NULL,
	"payment_method" varchar(50),
	"reference_number" varchar(100),
	"notes" text,
	"recorded_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "sla_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"case_id" uuid NOT NULL,
	"alert_type" varchar(20) NOT NULL,
	"message" text NOT NULL,
	"is_read" boolean DEFAULT false,
	"read_by" uuid,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" varchar(255) NOT NULL,
	"password_hash" varchar(255) NOT NULL,
	"name" varchar(255) NOT NULL,
	"role" varchar(20) NOT NULL,
	"phone" varchar(50),
	"is_active" boolean DEFAULT true,
	"last_login" timestamp with time zone,
	"preferences" jsonb DEFAULT '{}'::jsonb,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
ALTER TABLE "activity_logs" ADD CONSTRAINT "activity_logs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "case_notes" ADD CONSTRAINT "case_notes_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "case_notes" ADD CONSTRAINT "case_notes_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cases" ADD CONSTRAINT "cases_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cases" ADD CONSTRAINT "cases_dca_agency_id_dca_agencies_id_fk" FOREIGN KEY ("dca_agency_id") REFERENCES "public"."dca_agencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cases" ADD CONSTRAINT "cases_assigned_by_users_id_fk" FOREIGN KEY ("assigned_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "completed_cases_archive" ADD CONSTRAINT "completed_cases_archive_dca_agency_id_dca_agencies_id_fk" FOREIGN KEY ("dca_agency_id") REFERENCES "public"."dca_agencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "completed_cases_archive" ADD CONSTRAINT "completed_cases_archive_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dca_agencies" ADD CONSTRAINT "dca_agencies_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dca_performance_metrics" ADD CONSTRAINT "dca_performance_metrics_dca_agency_id_dca_agencies_id_fk" FOREIGN KEY ("dca_agency_id") REFERENCES "public"."dca_agencies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_records" ADD CONSTRAINT "payment_records_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_records" ADD CONSTRAINT "payment_records_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sla_alerts" ADD CONSTRAINT "sla_alerts_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sla_alerts" ADD CONSTRAINT "sla_alerts_read_by_users_id_fk" FOREIGN KEY ("read_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_activity_logs_user" ON "activity_logs" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_activity_logs_entity" ON "activity_logs" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "idx_activity_logs_action" ON "activity_logs" USING btree ("action");--> statement-breakpoint
CREATE INDEX "idx_activity_logs_created" ON "activity_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "idx_auth_sessions_token" ON "auth_sessions" USING btree ("token");--> statement-breakpoint
CREATE INDEX "idx_auth_sessions_user" ON "auth_sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_case_notes_case" ON "case_notes" USING btree ("case_id");--> statement-breakpoint
CREATE INDEX "idx_case_notes_author" ON "case_notes" USING btree ("author_id");--> statement-breakpoint
CREATE INDEX "idx_cases_status" ON "cases" USING btree ("status");--> statement-breakpoint
CREATE INDEX "idx_cases_priority" ON "cases" USING btree ("priority");--> statement-breakpoint
CREATE INDEX "idx_cases_dca" ON "cases" USING btree ("dca_agency_id");--> statement-breakpoint
CREATE INDEX "idx_cases_customer" ON "cases" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "idx_cases_sla" ON "cases" USING btree ("sla_status");--> statement-breakpoint
CREATE INDEX "idx_cases_case_number" ON "cases" USING btree ("case_number");--> statement-breakpoint
CREATE INDEX "idx_customers_name" ON "customers" USING btree ("name");--> statement-breakpoint
CREATE INDEX "idx_customers_phone" ON "customers" USING btree ("phone");--> statement-breakpoint
CREATE INDEX "idx_dca_agencies_user" ON "dca_agencies" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_dca_agencies_status" ON "dca_agencies" USING btree ("status");--> statement-breakpoint
CREATE INDEX "idx_dca_metrics_agency" ON "dca_performance_metrics" USING btree ("dca_agency_id");--> statement-breakpoint
CREATE INDEX "idx_dca_metrics_period" ON "dca_performance_metrics" USING btree ("period_start","period_end");--> statement-breakpoint
CREATE INDEX "idx_payment_records_case" ON "payment_records" USING btree ("case_id");--> statement-breakpoint
CREATE INDEX "idx_payment_records_date" ON "payment_records" USING btree ("payment_date");--> statement-breakpoint
CREATE INDEX "idx_sla_alerts_case" ON "sla_alerts" USING btree ("case_id");--> statement-breakpoint
CREATE INDEX "idx_sla_alerts_unread" ON "sla_alerts" USING btree ("is_read");--> statement-breakpoint
CREATE INDEX "idx_users_email" ON "users" USING btree ("email");