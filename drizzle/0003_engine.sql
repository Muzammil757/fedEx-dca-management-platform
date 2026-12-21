CREATE TYPE "public"."allocation_method" AS ENUM('auto', 'override');--> statement-breakpoint
CREATE TYPE "public"."customer_segment" AS ENUM('consumer', 'commercial');--> statement-breakpoint
CREATE TABLE "allocation_decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"case_id" uuid NOT NULL,
	"enterprise_org_id" uuid NOT NULL,
	"chosen_agency_id" uuid,
	"method" "allocation_method" NOT NULL,
	"scores" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"recovery_probability" numeric(5, 4),
	"priority_score" smallint,
	"reason" text,
	"batch_id" uuid,
	"decided_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "cases" ADD COLUMN "recovery_probability" numeric(5, 4);--> statement-breakpoint
ALTER TABLE "cases" ADD COLUMN "priority_score" smallint;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "segment" "customer_segment" DEFAULT 'consumer' NOT NULL;--> statement-breakpoint
ALTER TABLE "dca_agencies" ADD COLUMN "specializations" "customer_segment"[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
-- Backfill (hand-added): specializations from the legacy single value; 'both' covers both segments, anything else stays empty.
UPDATE "dca_agencies" SET "specializations" = CASE lower(trim("specialization")) WHEN 'consumer' THEN '{consumer}'::"customer_segment"[] WHEN 'commercial' THEN '{commercial}'::"customer_segment"[] WHEN 'both' THEN '{consumer,commercial}'::"customer_segment"[] ELSE '{}'::"customer_segment"[] END WHERE "specialization" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "dca_agencies" ADD COLUMN "max_active_cases" integer DEFAULT 50 NOT NULL;--> statement-breakpoint
ALTER TABLE "allocation_decisions" ADD CONSTRAINT "allocation_decisions_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "allocation_decisions" ADD CONSTRAINT "allocation_decisions_enterprise_org_id_organizations_id_fk" FOREIGN KEY ("enterprise_org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "allocation_decisions" ADD CONSTRAINT "allocation_decisions_chosen_agency_id_dca_agencies_id_fk" FOREIGN KEY ("chosen_agency_id") REFERENCES "public"."dca_agencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "allocation_decisions" ADD CONSTRAINT "allocation_decisions_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_allocation_decisions_case" ON "allocation_decisions" USING btree ("case_id");--> statement-breakpoint
CREATE INDEX "idx_allocation_decisions_enterprise_org" ON "allocation_decisions" USING btree ("enterprise_org_id");--> statement-breakpoint
CREATE INDEX "idx_allocation_decisions_batch" ON "allocation_decisions" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "idx_cases_priority_score" ON "cases" USING btree ("priority_score");