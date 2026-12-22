DROP INDEX "idx_cases_sla";--> statement-breakpoint
ALTER TABLE "cases" DROP COLUMN "aging_days";--> statement-breakpoint
ALTER TABLE "cases" DROP COLUMN "sla_deadline";--> statement-breakpoint
ALTER TABLE "cases" DROP COLUMN "time_remaining";--> statement-breakpoint
ALTER TABLE "cases" DROP COLUMN "sla_status";--> statement-breakpoint
ALTER TABLE "cases" DROP COLUMN "ai_probability";--> statement-breakpoint
ALTER TABLE "cases" DROP COLUMN "ai_next_action";--> statement-breakpoint
ALTER TABLE "cases" DROP COLUMN "ai_est_resolution";