CREATE TABLE "t3code_ticket_start" (
	"user_id" text,
	"client_request_id" text,
	"project_id" uuid NOT NULL,
	"ticket_id" text NOT NULL,
	"t3_project_id" text NOT NULL,
	"t3_project_title" text NOT NULL,
	"thread_id" text NOT NULL,
	"link" text,
	"started_at" timestamp with time zone NOT NULL,
	CONSTRAINT "t3code_ticket_start_pkey" PRIMARY KEY("user_id","client_request_id")
);
--> statement-breakpoint
CREATE INDEX "t3code_ticket_start_ticket_idx" ON "t3code_ticket_start" ("project_id","ticket_id");--> statement-breakpoint
ALTER TABLE "t3code_ticket_start" ADD CONSTRAINT "t3code_ticket_start_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "t3code_ticket_start" ADD CONSTRAINT "t3code_ticket_start_project_id_project_index_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project_index"("id") ON DELETE CASCADE;