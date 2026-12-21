CREATE OR REPLACE FUNCTION pp_notify_meta_cache()
RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('meta_cache', TG_ARGV[0]);
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER meta_cache_organization
AFTER INSERT OR UPDATE OR DELETE ON organization
FOR EACH STATEMENT EXECUTE FUNCTION pp_notify_meta_cache('access');--> statement-breakpoint
CREATE TRIGGER meta_cache_member
AFTER INSERT OR UPDATE OR DELETE ON member
FOR EACH STATEMENT EXECUTE FUNCTION pp_notify_meta_cache('access');--> statement-breakpoint
CREATE TRIGGER meta_cache_project_index
AFTER INSERT OR UPDATE OR DELETE ON project_index
FOR EACH STATEMENT EXECUTE FUNCTION pp_notify_meta_cache('access');--> statement-breakpoint
CREATE TRIGGER meta_cache_project_member
AFTER INSERT OR UPDATE OR DELETE ON project_member
FOR EACH STATEMENT EXECUTE FUNCTION pp_notify_meta_cache('access');--> statement-breakpoint
CREATE TRIGGER meta_cache_project_integration_link
AFTER INSERT OR UPDATE OR DELETE ON project_integration_link
FOR EACH STATEMENT EXECUTE FUNCTION pp_notify_meta_cache('github');--> statement-breakpoint
CREATE TRIGGER meta_cache_project_github_repository
AFTER INSERT OR UPDATE OR DELETE ON project_github_repository
FOR EACH STATEMENT EXECUTE FUNCTION pp_notify_meta_cache('github');--> statement-breakpoint
CREATE TRIGGER meta_cache_organization_integration
AFTER INSERT OR UPDATE OR DELETE ON organization_integration
FOR EACH STATEMENT EXECUTE FUNCTION pp_notify_meta_cache('github');--> statement-breakpoint
CREATE TRIGGER meta_cache_organization_github_integration
AFTER INSERT OR UPDATE OR DELETE ON organization_github_integration
FOR EACH STATEMENT EXECUTE FUNCTION pp_notify_meta_cache('github');--> statement-breakpoint
CREATE TRIGGER meta_cache_project_status
AFTER INSERT OR UPDATE OR DELETE ON project_status
FOR EACH STATEMENT EXECUTE FUNCTION pp_notify_meta_cache('statuses');
