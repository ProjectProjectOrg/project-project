CREATE TABLE "doc_space" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"organization_id" text NOT NULL,
	"kind" text NOT NULL,
	"project_id" uuid,
	"user_id" text,
	CONSTRAINT "doc_space_owner_check" CHECK (("kind" = 'general' and "project_id" is null and "user_id" is null)
        or ("kind" = 'personal' and "project_id" is null and "user_id" is not null)
        or ("kind" = 'project' and "project_id" is not null and "user_id" is null))
);--> statement-breakpoint
ALTER TABLE "doc_space" ADD CONSTRAINT "doc_space_organization_id_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "doc_space" ADD CONSTRAINT "doc_space_project_id_project_index_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project_index"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "doc_space" ADD CONSTRAINT "doc_space_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE UNIQUE INDEX "doc_space_general_uidx" ON "doc_space" ("organization_id") WHERE "kind" = 'general';--> statement-breakpoint
CREATE UNIQUE INDEX "doc_space_personal_uidx" ON "doc_space" ("organization_id","user_id") WHERE "kind" = 'personal';--> statement-breakpoint
CREATE UNIQUE INDEX "doc_space_project_uidx" ON "doc_space" ("project_id") WHERE "kind" = 'project';--> statement-breakpoint
ALTER TABLE "doc_room" DROP CONSTRAINT "doc_room_doc_fkey";--> statement-breakpoint
ALTER TABLE "doc_room_record" DROP CONSTRAINT "doc_room_record_doc_fkey";--> statement-breakpoint
ALTER TABLE "attachment_index" ADD COLUMN "space_id" uuid;--> statement-breakpoint
ALTER TABLE "attachment_reference" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "doc_index" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "doc_index" ADD COLUMN "space_id" uuid;--> statement-breakpoint
ALTER TABLE "doc_room" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "doc_room_record" ADD COLUMN "organization_id" text;--> statement-breakpoint
INSERT INTO "doc_space" ("organization_id", "kind", "project_id")
SELECT "organization_id", 'project', "id" FROM "project_index";--> statement-breakpoint
UPDATE "doc_index" d SET "organization_id" = s."organization_id", "space_id" = s."id"
FROM "doc_space" s WHERE s."project_id" = d."project_id";--> statement-breakpoint
UPDATE "doc_room" r SET "organization_id" = p."organization_id"
FROM "project_index" p WHERE p."id" = r."project_id";--> statement-breakpoint
UPDATE "doc_room_record" r SET "organization_id" = p."organization_id"
FROM "project_index" p WHERE p."id" = r."project_id";--> statement-breakpoint
UPDATE "attachment_reference" r SET "organization_id" = p."organization_id"
FROM "project_index" p WHERE p."id" = r."project_id";--> statement-breakpoint
DO $$
DECLARE
  duplicate record;
  fresh text;
BEGIN
  FOR duplicate IN
    SELECT "project_id", "organization_id", "doc_id" FROM (
      SELECT d."project_id", d."organization_id", d."doc_id",
        row_number() OVER (PARTITION BY d."organization_id", d."doc_id" ORDER BY p."created_at", p."id") AS "copy"
      FROM "doc_index" d JOIN "project_index" p ON p."id" = d."project_id"
    ) ranked WHERE "copy" > 1
  LOOP
    LOOP
      fresh := substr(md5(gen_random_uuid()::text), 1, 8);
      EXIT WHEN NOT EXISTS (
        SELECT 1 FROM "doc_index" WHERE "organization_id" = duplicate."organization_id" AND "doc_id" = fresh
      );
    END LOOP;
    UPDATE "doc_index" SET "doc_id" = fresh WHERE "project_id" = duplicate."project_id" AND "doc_id" = duplicate."doc_id";
    UPDATE "doc_index" SET "parent_id" = fresh WHERE "project_id" = duplicate."project_id" AND "parent_id" = duplicate."doc_id";
    UPDATE "doc_room" SET "doc_id" = fresh WHERE "project_id" = duplicate."project_id" AND "doc_id" = duplicate."doc_id";
    UPDATE "doc_room_record" SET "doc_id" = fresh WHERE "project_id" = duplicate."project_id" AND "doc_id" = duplicate."doc_id";
    UPDATE "attachment_reference" SET "holder_id" = fresh WHERE "project_id" = duplicate."project_id" AND "holder_kind" = 'doc' AND "holder_id" = duplicate."doc_id";
    UPDATE "sidebar_pin" SET "ref" = fresh WHERE "project_id" = duplicate."project_id" AND "kind" = 'doc' AND "ref" = duplicate."doc_id";
  END LOOP;
END $$;--> statement-breakpoint
ALTER TABLE "doc_index" ALTER COLUMN "space_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "doc_room_record" ALTER COLUMN "organization_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "attachment_reference" ALTER COLUMN "organization_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "doc_index" DROP CONSTRAINT "doc_index_project_id_project_index_id_fkey";--> statement-breakpoint
ALTER TABLE "attachment_reference" DROP CONSTRAINT "attachment_reference_pkey";--> statement-breakpoint
ALTER TABLE "sidebar_pin" DROP CONSTRAINT "sidebar_pin_pkey";--> statement-breakpoint
ALTER TABLE "doc_index" DROP COLUMN "project_id";--> statement-breakpoint
ALTER TABLE "doc_room" DROP COLUMN "project_id";--> statement-breakpoint
ALTER TABLE "doc_room_record" DROP COLUMN "project_id";--> statement-breakpoint
ALTER TABLE "doc_index" ADD PRIMARY KEY ("organization_id","doc_id");--> statement-breakpoint
ALTER TABLE "doc_room" ADD PRIMARY KEY ("organization_id","doc_id");--> statement-breakpoint
ALTER TABLE "attachment_reference" ALTER COLUMN "project_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "sidebar_pin" ALTER COLUMN "project_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "attachment_reference" ADD CONSTRAINT "attachment_reference_holder_key" UNIQUE NULLS NOT DISTINCT("attachment_id","organization_id","project_id","holder_kind","holder_id");--> statement-breakpoint
ALTER TABLE "sidebar_pin" ADD CONSTRAINT "sidebar_pin_target_key" UNIQUE NULLS NOT DISTINCT("user_id","organization_id","project_id","kind","ref");--> statement-breakpoint
CREATE INDEX "attachment_index_space_idx" ON "attachment_index" ("space_id");--> statement-breakpoint
CREATE INDEX "attachment_reference_doc_idx" ON "attachment_reference" ("organization_id","holder_id") WHERE "holder_kind" = 'doc';--> statement-breakpoint
CREATE UNIQUE INDEX "doc_index_path_uidx" ON "doc_index" ("space_id",lower("path"));--> statement-breakpoint
CREATE INDEX "doc_room_record_doc_idx" ON "doc_room_record" ("organization_id","doc_id","user_id");--> statement-breakpoint
ALTER TABLE "attachment_index" ADD CONSTRAINT "attachment_index_space_id_doc_space_id_fkey" FOREIGN KEY ("space_id") REFERENCES "doc_space"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "attachment_reference" ADD CONSTRAINT "attachment_reference_organization_id_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "doc_index" ADD CONSTRAINT "doc_index_organization_id_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "doc_index" ADD CONSTRAINT "doc_index_space_id_doc_space_id_fkey" FOREIGN KEY ("space_id") REFERENCES "doc_space"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "attachment_index" ADD CONSTRAINT "attachment_index_home_check" CHECK ("project_id" is null or "space_id" is null);--> statement-breakpoint
ALTER TABLE "attachment_reference" ADD CONSTRAINT "attachment_reference_project_check" CHECK ("project_id" is not null or "holder_kind" = 'doc');--> statement-breakpoint
ALTER TABLE "sidebar_pin" ADD CONSTRAINT "sidebar_pin_project_check" CHECK ("project_id" is not null or "kind" = 'doc');--> statement-breakpoint
ALTER TABLE "doc_room" ADD CONSTRAINT "doc_room_doc_fkey" FOREIGN KEY ("organization_id","doc_id") REFERENCES "doc_index"("organization_id","doc_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "doc_room_record" ADD CONSTRAINT "doc_room_record_doc_fkey" FOREIGN KEY ("organization_id","doc_id") REFERENCES "doc_index"("organization_id","doc_id") ON DELETE CASCADE;
