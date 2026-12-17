ALTER TABLE "doc_index" ADD COLUMN "updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "doc_index" ADD COLUMN "pinned" boolean DEFAULT false NOT NULL;