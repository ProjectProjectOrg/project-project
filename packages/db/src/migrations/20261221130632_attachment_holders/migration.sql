ALTER TABLE "attachment_reference" DROP CONSTRAINT "attachment_reference_pkey";--> statement-breakpoint
DROP INDEX "attachment_reference_ticket_idx";--> statement-breakpoint
ALTER TABLE "attachment_reference" RENAME COLUMN "ticket_id" TO "holder_id";--> statement-breakpoint
ALTER TABLE "attachment_reference" ADD COLUMN "holder_kind" text NOT NULL DEFAULT 'ticket';--> statement-breakpoint
ALTER TABLE "attachment_reference" ALTER COLUMN "holder_kind" DROP DEFAULT;--> statement-breakpoint
INSERT INTO "attachment_reference" ("attachment_id", "project_id", "holder_kind", "holder_id")
SELECT "attachment_id", "project_id", 'project_image', "slot" FROM "project_image_reference";--> statement-breakpoint
DROP TABLE "project_image_reference";--> statement-breakpoint
ALTER TABLE "attachment_reference" ADD CONSTRAINT "attachment_reference_pkey" PRIMARY KEY ("attachment_id","project_id","holder_kind","holder_id");--> statement-breakpoint
CREATE INDEX "attachment_reference_holder_idx" ON "attachment_reference" ("project_id","holder_kind","holder_id");--> statement-breakpoint
CREATE INDEX "attachment_reference_attachment_idx" ON "attachment_reference" ("attachment_id");--> statement-breakpoint
DROP INDEX "attachment_index_ticket_idx";--> statement-breakpoint
ALTER TABLE "attachment_index" DROP COLUMN "ticket_id";--> statement-breakpoint
CREATE INDEX "attachment_index_project_idx" ON "attachment_index" ("project_id");
