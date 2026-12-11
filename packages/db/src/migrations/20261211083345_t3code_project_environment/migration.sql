ALTER TABLE "user_t3code_project_link" ADD COLUMN "t3_environment_id" text;--> statement-breakpoint
UPDATE "user_t3code_project_link" AS link
SET "t3_environment_id" = integration."environment_id"
FROM "user_t3code_integration" AS integration
WHERE integration."user_id" = link."user_id";--> statement-breakpoint
DELETE FROM "user_t3code_project_link" WHERE "t3_environment_id" IS NULL;--> statement-breakpoint
ALTER TABLE "user_t3code_project_link" ALTER COLUMN "t3_environment_id" SET NOT NULL;
