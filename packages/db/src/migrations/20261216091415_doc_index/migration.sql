CREATE TABLE "doc_index" (
	"project_id" uuid,
	"doc_id" text,
	"parent_id" text,
	"title" text NOT NULL,
	"path" text NOT NULL,
	CONSTRAINT "doc_index_pkey" PRIMARY KEY("project_id","doc_id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "doc_index_path_uidx" ON "doc_index" ("project_id",lower("path"));--> statement-breakpoint
ALTER TABLE "doc_index" ADD CONSTRAINT "doc_index_project_id_project_index_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project_index"("id") ON DELETE CASCADE;