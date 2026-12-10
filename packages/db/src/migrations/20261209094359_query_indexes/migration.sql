CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
DROP INDEX "comment_index_author_idx";--> statement-breakpoint
CREATE INDEX "comment_index_author_idx" ON "comment_index" ("author_id","project_id","ticket_id","created_at" DESC);--> statement-breakpoint
DROP INDEX "ticket_relation_index_to_idx";--> statement-breakpoint
CREATE INDEX "ticket_relation_index_to_idx" ON "ticket_relation_index" ("project_id","to_ticket_id","kind","from_ticket_id");--> statement-breakpoint
CREATE INDEX "everhour_time_attribution_group_idx" ON "everhour_time_attribution" ("project_integration_link_id","group_id");--> statement-breakpoint
CREATE INDEX "inbox_entry_project_member_idx" ON "inbox_entry" ("project_id","user_id");--> statement-breakpoint
CREATE INDEX "inbox_entry_user_unread_idx" ON "inbox_entry" ("user_id","project_id") WHERE "state" = 'unread';--> statement-breakpoint
CREATE INDEX "project_github_repository_repo_idx" ON "project_github_repository" ("repo_id");--> statement-breakpoint
CREATE INDEX "ticket_index_title_trgm_idx" ON "ticket_index" USING gin (replace(lower("title"), 'ς', 'σ') gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "ticket_index_ticket_id_trgm_idx" ON "ticket_index" USING gin (lower("ticket_id") gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "ticket_index_tags_idx" ON "ticket_index" USING gin ("tags");--> statement-breakpoint
CREATE INDEX "ticket_index_active_status_idx" ON "ticket_index" ("project_id","status") WHERE "archived_at" is null;--> statement-breakpoint
CREATE INDEX "ticket_index_active_created_by_idx" ON "ticket_index" ("project_id","created_by") WHERE "archived_at" is null;--> statement-breakpoint
CREATE INDEX "ticket_index_active_type_idx" ON "ticket_index" ("project_id","type") WHERE "archived_at" is null;--> statement-breakpoint
CREATE INDEX "ticket_index_active_updated_idx" ON "ticket_index" ("project_id","updated_at" DESC,"ticket_id" DESC) WHERE "archived_at" is null;--> statement-breakpoint
CREATE INDEX "ticket_index_active_created_idx" ON "ticket_index" ("project_id","created_at" DESC,"ticket_id" DESC) WHERE "archived_at" is null;--> statement-breakpoint
CREATE INDEX "ticket_index_merged_pr_base_idx" ON "ticket_index" ("project_id","pr_base") WHERE "pr_state" = 'merged';--> statement-breakpoint
CREATE INDEX "ticket_index_active_branch_idx" ON "ticket_index" ("project_id","ticket_id") WHERE "branch" is not null and "archived_at" is null;--> statement-breakpoint
CREATE INDEX "ticket_relation_index_from_kind_idx" ON "ticket_relation_index" ("project_id","from_ticket_id","kind","to_ticket_id");