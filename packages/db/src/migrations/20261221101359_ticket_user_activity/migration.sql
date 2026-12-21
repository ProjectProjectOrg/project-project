CREATE TABLE "ticket_user_activity" (
	"project_id" uuid,
	"ticket_id" text,
	"user_id" text,
	"last_comment_at" timestamp with time zone,
	"assigned_event_id" uuid,
	"status_event_id" uuid,
	"non_git_status_event_id" uuid,
	"archived" boolean DEFAULT false NOT NULL,
	"ticket_updated_at" timestamp with time zone NOT NULL,
	"activity_at" timestamp with time zone,
	"non_git_activity_at" timestamp with time zone,
	CONSTRAINT "ticket_user_activity_pkey" PRIMARY KEY("project_id","ticket_id","user_id")
);
--> statement-breakpoint
CREATE INDEX "ticket_user_activity_recent_idx" ON "ticket_user_activity" ("user_id","project_id","activity_at" desc nulls last,"ticket_updated_at" DESC NULLS LAST,"ticket_id" DESC NULLS LAST) WHERE "archived" = false;--> statement-breakpoint
CREATE INDEX "ticket_user_activity_recent_non_git_idx" ON "ticket_user_activity" ("user_id","project_id","non_git_activity_at" desc nulls last,"ticket_updated_at" DESC NULLS LAST,"ticket_id" DESC NULLS LAST) WHERE "archived" = false;--> statement-breakpoint
ALTER TABLE "ticket_user_activity" ADD CONSTRAINT "ticket_user_activity_assigned_event_id_ticket_activity_id_fkey" FOREIGN KEY ("assigned_event_id") REFERENCES "ticket_activity"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "ticket_user_activity" ADD CONSTRAINT "ticket_user_activity_status_event_id_ticket_activity_id_fkey" FOREIGN KEY ("status_event_id") REFERENCES "ticket_activity"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "ticket_user_activity" ADD CONSTRAINT "ticket_user_activity_8zjn8lFab5gw_fkey" FOREIGN KEY ("non_git_status_event_id") REFERENCES "ticket_activity"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "ticket_user_activity" ADD CONSTRAINT "ticket_user_activity_ticket_fkey" FOREIGN KEY ("project_id","ticket_id") REFERENCES "ticket_index"("project_id","ticket_id") ON DELETE CASCADE;--> statement-breakpoint
CREATE OR REPLACE FUNCTION pp_assignee_owner(assignee_id text)
RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT CASE
    WHEN assignee_id LIKE 'agent:t3code:%' THEN substr(assignee_id, 14)
    ELSE assignee_id
  END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION pp_refresh_ticket_user_activity(p_project_id uuid, p_ticket_id text)
RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  v_created_by text;
  v_created_at timestamptz;
  v_assignees text[];
  v_archived boolean;
  v_updated_at timestamptz;
  v_status_id uuid;
  v_status_at timestamptz;
  v_non_git_status_id uuid;
  v_non_git_status_at timestamptz;
BEGIN
  SELECT created_by, created_at, assignees, (archived_at IS NOT NULL), updated_at
  INTO v_created_by, v_created_at, v_assignees, v_archived, v_updated_at
  FROM ticket_index
  WHERE project_id = p_project_id AND ticket_id = p_ticket_id;

  IF NOT FOUND THEN
    DELETE FROM ticket_user_activity
    WHERE project_id = p_project_id AND ticket_id = p_ticket_id;
    RETURN;
  END IF;

  SELECT id, occurred_at
  INTO v_status_id, v_status_at
  FROM ticket_activity
  WHERE project_id = p_project_id
    AND ticket_id = p_ticket_id
    AND (change->>'kind') = 'status_changed'
  ORDER BY occurred_at DESC, seq DESC
  LIMIT 1;

  SELECT id, occurred_at
  INTO v_non_git_status_id, v_non_git_status_at
  FROM ticket_activity
  WHERE project_id = p_project_id
    AND ticket_id = p_ticket_id
    AND (change->>'kind') = 'status_changed'
    AND cause IS DISTINCT FROM 'git_automation'
  ORDER BY occurred_at DESC, seq DESC
  LIMIT 1;

  WITH assigned_users AS (
    SELECT DISTINCT pp_assignee_owner(a) AS user_id
    FROM unnest(v_assignees) AS a
  ),
  commenters AS (
    SELECT author_id AS user_id, max(created_at) AS last_comment_at
    FROM comment_index
    WHERE project_id = p_project_id
      AND ticket_id = p_ticket_id
      AND author_id IS NOT NULL
    GROUP BY author_id
  ),
  touched_users AS (
    SELECT v_created_by AS user_id
    UNION
    SELECT user_id FROM assigned_users
    UNION
    SELECT user_id FROM commenters
  ),
  assigned_events AS (
    SELECT DISTINCT ON (o.owner_id)
      o.owner_id AS user_id,
      a.id,
      a.occurred_at
    FROM ticket_activity a
    CROSS JOIN LATERAL jsonb_array_elements_text(
      CASE
        WHEN jsonb_typeof(a.change->'added') = 'array' THEN a.change->'added'
        ELSE '[]'::jsonb
      END
    ) AS added_id
    CROSS JOIN LATERAL (SELECT pp_assignee_owner(added_id) AS owner_id) o
    WHERE a.project_id = p_project_id
      AND a.ticket_id = p_ticket_id
      AND (a.change->>'kind') = 'assignees_changed'
      AND o.owner_id IN (SELECT user_id FROM assigned_users)
    ORDER BY o.owner_id, a.occurred_at DESC, a.seq DESC
  ),
  computed AS (
    SELECT
      u.user_id,
      c.last_comment_at,
      CASE WHEN au.user_id IS NOT NULL THEN ae.id END AS assigned_event_id,
      CASE WHEN (u.user_id = v_created_by OR au.user_id IS NOT NULL) THEN v_status_id END AS status_event_id,
      CASE WHEN (u.user_id = v_created_by OR au.user_id IS NOT NULL) THEN v_non_git_status_id END AS non_git_status_event_id,
      GREATEST(
        CASE WHEN u.user_id = v_created_by THEN v_created_at END,
        c.last_comment_at,
        CASE WHEN au.user_id IS NOT NULL THEN ae.occurred_at END,
        CASE WHEN (u.user_id = v_created_by OR au.user_id IS NOT NULL) THEN v_status_at END
      ) AS activity_at,
      GREATEST(
        CASE WHEN u.user_id = v_created_by THEN v_created_at END,
        c.last_comment_at,
        CASE WHEN au.user_id IS NOT NULL THEN ae.occurred_at END,
        CASE WHEN (u.user_id = v_created_by OR au.user_id IS NOT NULL) THEN v_non_git_status_at END
      ) AS non_git_activity_at
    FROM touched_users u
    LEFT JOIN assigned_users au ON au.user_id = u.user_id
    LEFT JOIN commenters c ON c.user_id = u.user_id
    LEFT JOIN assigned_events ae ON ae.user_id = u.user_id
  ),
  pruned AS (
    DELETE FROM ticket_user_activity tua
    WHERE tua.project_id = p_project_id
      AND tua.ticket_id = p_ticket_id
      AND NOT EXISTS (SELECT 1 FROM computed c WHERE c.user_id = tua.user_id)
  )
  INSERT INTO ticket_user_activity (
    project_id,
    ticket_id,
    user_id,
    last_comment_at,
    assigned_event_id,
    status_event_id,
    non_git_status_event_id,
    archived,
    ticket_updated_at,
    activity_at,
    non_git_activity_at
  )
  SELECT
    p_project_id,
    p_ticket_id,
    c.user_id,
    c.last_comment_at,
    c.assigned_event_id,
    c.status_event_id,
    c.non_git_status_event_id,
    v_archived,
    v_updated_at,
    c.activity_at,
    c.non_git_activity_at
  FROM computed c
  ON CONFLICT (project_id, ticket_id, user_id) DO UPDATE SET
    last_comment_at = EXCLUDED.last_comment_at,
    assigned_event_id = EXCLUDED.assigned_event_id,
    status_event_id = EXCLUDED.status_event_id,
    non_git_status_event_id = EXCLUDED.non_git_status_event_id,
    archived = EXCLUDED.archived,
    ticket_updated_at = EXCLUDED.ticket_updated_at,
    activity_at = EXCLUDED.activity_at,
    non_git_activity_at = EXCLUDED.non_git_activity_at;
END;
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION pp_sync_tua_ticket()
RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND OLD.created_by IS NOT DISTINCT FROM NEW.created_by
     AND OLD.created_at IS NOT DISTINCT FROM NEW.created_at
     AND OLD.assignees IS NOT DISTINCT FROM NEW.assignees
     AND (OLD.archived_at IS NULL) = (NEW.archived_at IS NULL)
     AND OLD.updated_at IS NOT DISTINCT FROM NEW.updated_at
  THEN
    RETURN NULL;
  END IF;
  PERFORM pp_refresh_ticket_user_activity(NEW.project_id, NEW.ticket_id);
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER sync_ticket_user_activity_on_ticket
AFTER INSERT OR UPDATE OF created_by, created_at, assignees, archived_at, updated_at ON ticket_index
FOR EACH ROW EXECUTE FUNCTION pp_sync_tua_ticket();--> statement-breakpoint
CREATE OR REPLACE FUNCTION pp_sync_tua_comment()
RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'DELETE' THEN
    PERFORM pp_refresh_ticket_user_activity(NEW.project_id, NEW.ticket_id);
  END IF;
  IF TG_OP = 'DELETE' OR (TG_OP = 'UPDATE' AND (OLD.project_id IS DISTINCT FROM NEW.project_id OR OLD.ticket_id IS DISTINCT FROM NEW.ticket_id)) THEN
    PERFORM pp_refresh_ticket_user_activity(OLD.project_id, OLD.ticket_id);
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER sync_ticket_user_activity_on_comment
AFTER INSERT OR DELETE OR UPDATE OF author_id, created_at ON comment_index
FOR EACH ROW EXECUTE FUNCTION pp_sync_tua_comment();--> statement-breakpoint
CREATE OR REPLACE FUNCTION pp_sync_tua_activity()
RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_new_relevant boolean := false;
  v_old_relevant boolean := false;
BEGIN
  IF TG_OP <> 'DELETE' THEN
    v_new_relevant := (NEW.change->>'kind') IN ('assignees_changed', 'status_changed');
  END IF;
  IF TG_OP <> 'INSERT' THEN
    v_old_relevant := (OLD.change->>'kind') IN ('assignees_changed', 'status_changed');
  END IF;
  IF v_new_relevant THEN
    PERFORM pp_refresh_ticket_user_activity(NEW.project_id, NEW.ticket_id);
  END IF;
  IF v_old_relevant AND (TG_OP = 'DELETE' OR OLD.project_id IS DISTINCT FROM NEW.project_id OR OLD.ticket_id IS DISTINCT FROM NEW.ticket_id) THEN
    PERFORM pp_refresh_ticket_user_activity(OLD.project_id, OLD.ticket_id);
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER sync_ticket_user_activity_on_activity
AFTER INSERT OR UPDATE OR DELETE ON ticket_activity
FOR EACH ROW EXECUTE FUNCTION pp_sync_tua_activity();--> statement-breakpoint
SELECT pp_refresh_ticket_user_activity(project_id, ticket_id) FROM ticket_index;