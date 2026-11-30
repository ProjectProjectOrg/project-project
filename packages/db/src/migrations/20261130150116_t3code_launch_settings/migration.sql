CREATE TABLE "user_t3code_project_link" (
	"user_id" text,
	"project_id" uuid,
	"t3_project_id" text NOT NULL,
	"t3_project_title" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_t3code_project_link_pkey" PRIMARY KEY("user_id","project_id")
);
--> statement-breakpoint
ALTER TABLE "user_settings" ADD COLUMN "t3code_prompt_template" text;--> statement-breakpoint
ALTER TABLE "user_settings" ADD COLUMN "t3code_model_selection" jsonb;--> statement-breakpoint
ALTER TABLE "user_settings" ADD COLUMN "t3code_runtime_mode" text;--> statement-breakpoint
ALTER TABLE "user_settings" ADD COLUMN "t3code_workspace" text;--> statement-breakpoint
ALTER TABLE "user_t3code_project_link" ADD CONSTRAINT "user_t3code_project_link_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "user_t3code_project_link" ADD CONSTRAINT "user_t3code_project_link_project_id_project_index_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project_index"("id") ON DELETE CASCADE;