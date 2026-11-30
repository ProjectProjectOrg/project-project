CREATE TABLE "github_installation_budget" (
	"installation_id" text PRIMARY KEY,
	"limit" integer NOT NULL,
	"remaining" integer NOT NULL,
	"reset_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "github_ticket_sync" (
	"project_id" uuid,
	"ticket_id" text,
	"next_check_at" timestamp with time zone,
	"priority" integer NOT NULL,
	"last_checked_at" timestamp with time zone,
	"last_activity_at" timestamp with time zone,
	"failures" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "github_ticket_sync_pkey" PRIMARY KEY("project_id","ticket_id")
);
--> statement-breakpoint
ALTER TABLE "organization_github_integration" ADD COLUMN "last_webhook_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "github_ticket_sync_due_idx" ON "github_ticket_sync" ("next_check_at") WHERE "next_check_at" is not null;--> statement-breakpoint
ALTER TABLE "github_ticket_sync" ADD CONSTRAINT "github_ticket_sync_ticket_fkey" FOREIGN KEY ("project_id","ticket_id") REFERENCES "ticket_index"("project_id","ticket_id") ON DELETE CASCADE;