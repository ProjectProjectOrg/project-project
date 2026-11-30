DROP INDEX "member_organizationId_idx";--> statement-breakpoint
DROP INDEX "organization_slug_uidx";--> statement-breakpoint
DROP INDEX "project_tag_project_idx";--> statement-breakpoint
DROP INDEX "project_status_project_idx";--> statement-breakpoint
DROP INDEX "attachment_index_org_idx";--> statement-breakpoint
DROP INDEX "oauthClientResource_clientId_idx";--> statement-breakpoint
DROP INDEX "figma_link_index_file_idx";--> statement-breakpoint
CREATE INDEX "ticket_activity_actor_user_idx" ON "ticket_activity" ("actor_user_id") WHERE "actor_user_id" is not null;