CREATE TABLE "doc_room" (
	"project_id" uuid,
	"doc_id" text,
	"state" bytea NOT NULL,
	"incarnation" text NOT NULL,
	"seed_contract" integer NOT NULL,
	"version" integer NOT NULL,
	"file_hash" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "doc_room_pkey" PRIMARY KEY("project_id","doc_id")
);
--> statement-breakpoint
CREATE TABLE "doc_room_record" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"project_id" uuid NOT NULL,
	"doc_id" text NOT NULL,
	"user_id" text NOT NULL,
	"generation" text,
	"text" text NOT NULL,
	"state" bytea NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "doc_room_record_doc_idx" ON "doc_room_record" ("project_id","doc_id","user_id");--> statement-breakpoint
ALTER TABLE "doc_room" ADD CONSTRAINT "doc_room_doc_fkey" FOREIGN KEY ("project_id","doc_id") REFERENCES "doc_index"("project_id","doc_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "doc_room_record" ADD CONSTRAINT "doc_room_record_doc_fkey" FOREIGN KEY ("project_id","doc_id") REFERENCES "doc_index"("project_id","doc_id") ON DELETE CASCADE;