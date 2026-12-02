CREATE TABLE "doc_index" (
	"project_id" uuid,
	"kind" text,
	"path" text,
	"doc_id" text,
	CONSTRAINT "doc_index_pkey" PRIMARY KEY("project_id","kind","path")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "doc_index_doc_id_uidx" ON "doc_index" ("project_id","doc_id");--> statement-breakpoint
ALTER TABLE "doc_index" ADD CONSTRAINT "doc_index_project_id_project_index_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project_index"("id") ON DELETE CASCADE;