ALTER TABLE "t3code_ticket_start" RENAME TO "agent_start";--> statement-breakpoint
ALTER TABLE "agent_start" RENAME CONSTRAINT "t3code_ticket_start_pkey" TO "agent_start_pkey";--> statement-breakpoint
ALTER TABLE "agent_start" RENAME CONSTRAINT "t3code_ticket_start_user_id_user_id_fkey" TO "agent_start_user_id_user_id_fkey";--> statement-breakpoint
ALTER TABLE "agent_start" RENAME CONSTRAINT "t3code_ticket_start_project_id_project_index_id_fkey" TO "agent_start_project_id_project_index_id_fkey";--> statement-breakpoint
ALTER INDEX "t3code_ticket_start_ticket_idx" RENAME TO "agent_start_ticket_idx";--> statement-breakpoint
ALTER TABLE "agent_start" RENAME COLUMN "t3_project_id" TO "location_id";--> statement-breakpoint
ALTER TABLE "agent_start" RENAME COLUMN "t3_project_title" TO "location";--> statement-breakpoint
ALTER TABLE "agent_start" ADD COLUMN "provider" text;--> statement-breakpoint
UPDATE "agent_start" SET "provider" = 't3code';--> statement-breakpoint
ALTER TABLE "agent_start" ALTER COLUMN "provider" SET NOT NULL;--> statement-breakpoint
UPDATE "ticket_activity"
SET "change" = jsonb_build_object(
  'kind', 'agent_started',
  'provider', 't3code',
  'threadId', "change"->'threadId',
  'link', "change"->'link',
  'location', "change"->'t3Project'
)
WHERE "change"->>'kind' = 't3code_started';--> statement-breakpoint
UPDATE "ticket_activity"
SET "change" = "change" || '{"kind": "agent_start_failed", "provider": "t3code"}'::jsonb
WHERE "change"->>'kind' = 't3code_start_failed';--> statement-breakpoint
UPDATE "inbox_entry"
SET "latest" = "latest" || '{"kind": "agent_start_failed", "provider": "t3code"}'::jsonb
WHERE "latest"->>'kind' = 't3code_start_failed';
