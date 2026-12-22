DROP INDEX "uq_dca_metrics_agency_period";--> statement-breakpoint
-- Hand-edited: added nullable, backfilled, then made NOT NULL (drizzle-kit generated ADD COLUMN ... NOT NULL, which fails on existing rows).
ALTER TABLE "dca_performance_metrics" ADD COLUMN "enterprise_org_id" uuid;--> statement-breakpoint
-- Backfill (hand-added): the enterprise with the most cases at the agency, else the oldest enterprise.
UPDATE "dca_performance_metrics" m SET "enterprise_org_id" = COALESCE((SELECT c."enterprise_org_id" FROM "cases" c WHERE c."dca_agency_id" = m."dca_agency_id" GROUP BY c."enterprise_org_id" ORDER BY count(*) DESC LIMIT 1), (SELECT o."id" FROM "organizations" o WHERE o."type" = 'enterprise' ORDER BY o."created_at" LIMIT 1));--> statement-breakpoint
ALTER TABLE "dca_performance_metrics" ALTER COLUMN "enterprise_org_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "dca_performance_metrics" ADD CONSTRAINT "dca_performance_metrics_enterprise_org_id_organizations_id_fk" FOREIGN KEY ("enterprise_org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_dca_metrics_agency_enterprise_period" ON "dca_performance_metrics" USING btree ("dca_agency_id","enterprise_org_id","period_start");
