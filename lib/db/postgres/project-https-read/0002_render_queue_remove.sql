-- Switch the app render queue off supabase-https first. This removes only the
-- v2 render queue view and its five job column grants; the v1 profile and its
-- approval list stay. 0001_remove refuses to run while this view exists.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '5s';
SELECT pg_advisory_xact_lock(175840031, 1);
LOCK TABLE dream.projects, dream.stage_states, dream.jobs IN SHARE UPDATE EXCLUSIVE MODE;

DO $preflight$
BEGIN
  IF (SELECT count(*) FROM pg_class
      WHERE oid = to_regclass('project_read.render_queue') AND relkind = 'v' AND relowner = to_regrole(current_user)
        AND obj_description(oid,'pg_class') = 'Dream project HTTPS render queue v2 relation') <> 1 OR
     (SELECT count(*) FROM pg_namespace
      WHERE nspowner = to_regrole(current_user) AND nspname = 'project_read'
        AND obj_description(oid,'pg_namespace') = 'Dream project HTTPS read candidate v1 profile') <> 1 THEN
    RAISE EXCEPTION 'project HTTPS render queue v2: version marker missing or installer changed';
  END IF;
END
$preflight$;

DROP VIEW project_read.render_queue RESTRICT;
REVOKE SELECT (id,kind,created_at,updated_at,finished_at) ON dream.jobs FROM authenticated RESTRICT;

DO $verify$
BEGIN
  IF (SELECT array_agg(attname::text ORDER BY attname::text) FROM pg_attribute
      WHERE attrelid = 'dream.jobs'::regclass AND attnum > 0 AND NOT attisdropped
        AND has_column_privilege('authenticated','dream.jobs',attnum,'SELECT')) IS DISTINCT FROM ARRAY['project_id','status'] THEN
    RAISE EXCEPTION 'project HTTPS render queue v2: job grants did not return to v1';
  END IF;
END
$verify$;
COMMIT;
